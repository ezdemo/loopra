package controller

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Both the swap and the relaunch run as the original user, after the desktop
// releases its local server and workspace. The AppImage replacement is already
// on the same filesystem, so a failed rename leaves the old image in place.
const desktopRelaunchLinux = `
pid=$1; target=$2; staged=$3; replacement=$4; extract=$5
shift 5
while kill -0 "$pid" 2>/dev/null; do sleep 1; done
if [ -n "$replacement" ]; then
    if ! mv -fT -- "$replacement" "$target"; then
        rm -f -- "$replacement"
        echo 'Could not replace the AppImage; restarting the previous version.' >&2
    fi
    unset APPIMAGE APPDIR ARGV0 OWD
    if [ "$extract" = 1 ]; then export APPIMAGE_EXTRACT_AND_RUN=1; fi
fi
rm -f -- "$staged"
exec "$target" "$@" </dev/null >/dev/null 2>&1
`

func linuxDesktopPackageExtension(packageType string) string {
	switch packageType {
	case "deb", "rpm":
		return "." + packageType
	case "appimage":
		return ".AppImage"
	default:
		return ""
	}
}

func validateLinuxDesktopPackage(path, packageType string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	var header [11]byte
	if _, err := io.ReadFull(file, header[:]); err == nil {
		switch packageType {
		case "deb":
			if string(header[:8]) == "!<arch>\n" {
				return nil
			}
		case "rpm":
			if string(header[:4]) == "\xed\xab\xee\xdb" {
				return nil
			}
		case "appimage":
			if string(header[:4]) == "\x7fELF" && string(header[8:]) == "AI\x02" {
				return nil
			}
		}
	}
	return fmt.Errorf("下载包不是有效的 %s 安装包", packageType)
}

// Called with u.mu held. Package authorization and installation can take
// longer than a request, so publish state and keep the desktop open.
func (u *desktopUpdater) startLinuxDesktopInstall(stagingDir, packageType string, asset desktopAsset) {
	u.state.Status, u.state.Error = "installing", ""
	u.state.Revision++
	staged := filepath.Join(stagingDir, u.stagedPackage())
	go func() {
		if err := verifyStagedLinuxUpdate(staged, asset); err != nil {
			os.RemoveAll(stagingDir)
			u.mu.Lock()
			defer u.mu.Unlock()
			u.staged = ""
			u.failLocked(err)
			return
		}
		if err := u.applyLinuxDesktopUpdate(staged, packageType); err != nil {
			u.mu.Lock()
			defer u.mu.Unlock()
			u.state.Status, u.state.Error = "downloaded", err.Error()
			u.state.Revision++
			return
		}
		time.AfterFunc(500*time.Millisecond, u.quit)
	}()
}

func verifyStagedLinuxUpdate(staged string, asset desktopAsset) error {
	file, err := os.Open(staged)
	if err != nil {
		return fmt.Errorf("更新包不可读，请重新下载：%w", err)
	}
	defer file.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(file, maxDesktopDownload+1))
	if err != nil || size != asset.Size ||
		!strings.EqualFold("sha256:"+hex.EncodeToString(hash.Sum(nil)), asset.Digest) {
		return fmt.Errorf("更新包已损坏，请重新下载")
	}
	return nil
}

func (u *desktopUpdater) applyLinuxDesktopUpdate(staged, packageType string) error {
	staged, err := filepath.Abs(staged)
	if err != nil {
		return err
	}
	target, replacement, extract := u.executable, "", ""
	stagingDir := filepath.Dir(staged)
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	if packageType == "appimage" {
		appDir := os.Getenv("APPDIR")
		target, err = runningAppImage(u.executable, appDir, os.Getenv("APPIMAGE"))
		if err != nil {
			return err
		}
		// The runtime strips --appimage-extract-and-run from the app's argv.
		if strings.HasPrefix(filepath.Base(appDir), "appimage_extracted_") {
			extract = "1"
		}
		replacement, err = stageAppImageReplacement(staged, target)
		if err != nil {
			return err
		}
	} else {
		command := linuxPackageInstallCommand(packageType, staged)
		if err := runLinuxPackageInstall(command, stagingDir); err != nil {
			return err
		}
	}
	args := []string{"-c", desktopRelaunchLinux, "loopra-relaunch", strconv.Itoa(os.Getpid()), target, staged, replacement, extract}
	cmd := exec.Command("/bin/sh", append(args, os.Args[1:]...)...)
	cmd.Dir = cwd
	if err := startDesktopHelper(cmd, stagingDir); err != nil {
		if replacement != "" {
			os.Remove(replacement)
			return fmt.Errorf("无法启动 AppImage 更新程序：%w", err)
		}
		return fmt.Errorf("更新已安装，请手动重启 Loopra：%w", err)
	}
	return nil
}

func linuxPackageInstallCommand(packageType, path string) *exec.Cmd {
	manager := "/usr/bin/apt-get"
	if packageType == "rpm" {
		manager = "/usr/bin/dnf"
	}
	return exec.Command("/usr/bin/pkexec", "--disable-internal-agent", manager, "-y", "install", path)
}

func runLinuxPackageInstall(cmd *exec.Cmd, stagingDir string) error {
	log, err := openDesktopInstallLog(stagingDir)
	if err != nil {
		return err
	}
	defer log.Close()
	cmd.Stdout, cmd.Stderr = log, log
	switch err := cmd.Run(); err := err.(type) {
	case nil:
		return nil
	case *exec.ExitError:
		switch err.ExitCode() {
		case 126:
			return fmt.Errorf("已取消管理员授权，可重试安装")
		case 127:
			return fmt.Errorf("无法获得管理员授权，请确认桌面已启用系统授权服务后重试")
		}
		return fmt.Errorf("系统包管理器安装失败，请查看日志后重试：%s", log.Name())
	default:
		return fmt.Errorf("无法启动系统安装程序，请确认已安装 polkit 和对应的包管理器：%w", err)
	}
}

func runningAppImage(executable, appDir, image string) (string, error) {
	invalid := fmt.Errorf("找不到正在运行的 AppImage 文件，请从原始 AppImage 文件启动 Loopra 后重试")
	if !filepath.IsAbs(appDir) || !filepath.IsAbs(image) {
		return "", invalid
	}
	root, err := filepath.EvalSymlinks(appDir)
	if err != nil {
		return "", invalid
	}
	relative, err := filepath.Rel(root, executable)
	if err != nil || relative == "." || !filepath.IsLocal(relative) {
		return "", invalid
	}
	target, err := filepath.EvalSymlinks(image)
	if err != nil {
		return "", invalid
	}
	info, err := os.Stat(target)
	if err != nil || !info.Mode().IsRegular() || validateLinuxDesktopPackage(target, "appimage") != nil {
		return "", invalid
	}
	return target, nil
}

func stageAppImageReplacement(staged, target string) (string, error) {
	original, err := os.Stat(target)
	if err != nil {
		return "", err
	}
	source, err := os.Open(staged)
	if err != nil {
		return "", err
	}
	defer source.Close()
	replacement, err := os.CreateTemp(filepath.Dir(target), ".loopra-update-*")
	if err != nil {
		return "", fmt.Errorf("无法写入 AppImage 所在目录，请将它移到可写目录后重试：%w", err)
	}
	path := replacement.Name()
	_, err = io.Copy(replacement, source)
	if err == nil {
		err = replacement.Chmod(original.Mode().Perm())
	}
	if err == nil {
		err = replacement.Sync()
	}
	if err := errors.Join(err, replacement.Close()); err != nil {
		os.Remove(path)
		return "", fmt.Errorf("无法在原目录准备新版 AppImage，请检查磁盘空间和目录权限后重试：%w", err)
	}
	return path, nil
}
