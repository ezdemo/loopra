package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

const testAppImageHeader = "\x7fELF\x02\x01\x01\x00AI\x02"

func TestDesktopLinuxDownloadsMatchingFormatAndArchitecture(t *testing.T) {
	for _, test := range []struct{ kind, extension, data string }{
		{"deb", ".deb", "!<arch>\ndebian-binary"},
		{"rpm", ".rpm", "\xed\xab\xee\xdb package"},
		{"appimage", ".AppImage", testAppImageHeader + "image"},
		{"", "", "\x7fELFplain executable"},
	} {
		for _, arch := range []string{"amd64", "arm64"} {
			t.Run(arch+"/"+test.kind, func(t *testing.T) {
				u := desktopTestUpdater(t)
				u.platform, u.arch, u.state.PackageType = "linux", arch, test.kind
				data := []byte(test.data)
				asset := desktopTestAsset(data)
				wrongArch := "arm64"
				if arch == "arm64" {
					wrongArch = "amd64"
				}
				asset.Name = "loopra-desktop-linux-" + arch + test.extension
				asset.URL = "https://github.com/ezdemo/loopra-release/releases/download/v26.11.102/" + asset.Name
				u.client.Transport = desktopTransport(func(r *http.Request) (*http.Response, error) {
					if strings.HasSuffix(r.URL.Path, "/latest") {
						return desktopJSON(desktopRelease{Tag: "v26.11.102", Assets: []desktopAsset{
							{Name: "loopra-desktop-linux-" + wrongArch + test.extension},
							{Name: asset.Name + ".other"},
							asset,
						}}), nil
					}
					if r.URL.String() != asset.URL {
						return nil, fmt.Errorf("unexpected asset URL %s", r.URL)
					}
					return desktopResponse(data), nil
				})
				u.startCheck()
				waitDesktopStatus(t, u, "downloaded")
				name := "package"
				if test.extension != "" {
					name = "Loopra-Update" + test.extension
				}
				if staged, err := os.ReadFile(filepath.Join(u.staged, name)); err != nil || !bytes.Equal(staged, data) {
					t.Fatalf("staged package = %q, %v", staged, err)
				}
			})
		}
	}
}

func TestLinuxDesktopRejectsChangedPackageBeforeInstalling(t *testing.T) {
	u := desktopTestUpdater(t)
	u.platform, u.state.PackageType, u.state.Status = "linux", "deb", "downloaded"
	u.asset = desktopTestAsset([]byte("original archive"))
	u.staged = t.TempDir()
	if err := os.WriteFile(filepath.Join(u.staged, u.stagedPackage()), []byte("changed archive!"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := u.install(); err != nil {
		t.Fatal(err)
	}
	if state := waitDesktopStatus(t, u, "error"); !strings.Contains(state.Error, "已损坏") || u.staged != "" {
		t.Fatalf("changed package reached the installer: %+v", state)
	}
}

func TestLinuxDesktopInstallFailureKeepsDownloadedPackageForRetry(t *testing.T) {
	u := desktopTestUpdater(t)
	u.platform, u.state.PackageType, u.state.Status = "linux", "appimage", "downloaded"
	t.Setenv("APPIMAGE", "")
	data := []byte(testAppImageHeader + "update")
	u.asset = desktopTestAsset(data)
	u.staged = t.TempDir()
	path := filepath.Join(u.staged, u.stagedPackage())
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := u.install(); err != nil {
			t.Fatal(err)
		}
		if state := waitDesktopStatus(t, u, "downloaded"); !strings.Contains(state.Error, "找不到正在运行的 AppImage") {
			t.Fatalf("retry state after failed install = %+v", state)
		}
		if staged, err := os.ReadFile(path); err != nil || !bytes.Equal(staged, data) {
			t.Fatalf("install failure lost the update: %q, %v", staged, err)
		}
	}
}

func TestLinuxAppImageUpdateTargetsOriginalImage(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks and executable modes")
	}
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	appDir := filepath.Join(root, "appimage_extracted_fixture")
	exe := filepath.Join(appDir, "usr/lib/loopra-desktop/loopra-desktop")
	if err := os.MkdirAll(filepath.Dir(exe), 0o700); err != nil {
		t.Fatal(err)
	}
	image := filepath.Join(root, "Loopra original")
	alias := filepath.Join(root, "Loopra alias.AppImage")
	newImage := filepath.Join(root, "download.AppImage")
	for path, content := range map[string]string{exe: "\x7fELFplain executable", image: testAppImageHeader + "old", newImage: testAppImageHeader + "new"} {
		if err := os.WriteFile(path, []byte(content), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(image, alias); err != nil {
		t.Fatal(err)
	}
	target, err := runningAppImage(exe, appDir, alias)
	if err != nil || target != image {
		t.Fatalf("target = %q, %v", target, err)
	}
	for _, fixture := range [][2]string{{exe, exe}, {filepath.Join(root, "other"), alias}, {exe, ""}} {
		if _, err := runningAppImage(fixture[0], appDir, fixture[1]); err == nil {
			t.Fatalf("invalid AppImage launch accepted: %q", fixture)
		}
	}
	replacement, err := stageAppImageReplacement(newImage, target)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(replacement)
	if err != nil || info.Mode().Perm() != 0o700 || filepath.Dir(replacement) != filepath.Dir(target) {
		t.Fatalf("wrong replacement location or mode: %q, %v, %v", replacement, info, err)
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != testAppImageHeader+"old" {
		t.Fatalf("preparing the update changed the live AppImage: %q, %v", data, err)
	}
}

func TestLinuxDesktopRelaunch(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Linux relaunch helper")
	}
	for _, kind := range []string{"native-package", "appimage", "failed-swap"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			target, staged := filepath.Join(dir, "Loopra app"), filepath.Join(dir, "download")
			replacement := ""
			script := "#!/bin/sh\nprintf '%s\\n' \"$APPIMAGE_EXTRACT_AND_RUN\" \"$APPDIR\" \"$@\" > \"$LOOPRA_TEST_LAUNCH_OUTPUT\"\n"
			launchOutput := filepath.Join(dir, "launch-output")
			t.Setenv("LOOPRA_TEST_LAUNCH_OUTPUT", launchOutput)
			t.Setenv("APPIMAGE_EXTRACT_AND_RUN", "")
			t.Setenv("APPDIR", "")
			if kind != "native-package" {
				replacement = filepath.Join(dir, "replacement")
				if kind == "appimage" {
					if err := os.WriteFile(replacement, []byte(script), 0o700); err != nil {
						t.Fatal(err)
					}
					script = "#!/bin/sh\nexit 42\n"
				}
				t.Setenv("APPDIR", filepath.Join(dir, "old mount"))
			}
			for path, content := range map[string]string{staged: "download", target: script} {
				if err := os.WriteFile(path, []byte(content), 0o700); err != nil {
					t.Fatal(err)
				}
			}
			extract := ""
			if kind != "native-package" {
				extract = "1"
			}
			cmd := exec.Command("/bin/sh", "-c", desktopRelaunchLinux, "loopra-relaunch", "2147483647", target, staged, replacement, extract, "--home", "with space", "")
			if log, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("relaunch helper failed: %v\n%s", err, log)
			}
			output, err := os.ReadFile(launchOutput)
			if err != nil || string(output) != extract+"\n\n--home\nwith space\n\n" {
				t.Fatalf("relaunch result = %q, %v", output, err)
			}
			if _, err := os.Stat(staged); !os.IsNotExist(err) {
				t.Fatalf("completed update left the downloaded package: %v", err)
			}
		})
	}
}

func TestLinuxDesktopAuthorizationAndPackageManager(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix authorization command")
	}
	path := filepath.Join(t.TempDir(), "verified package")
	for kind, manager := range map[string]string{"deb": "/usr/bin/apt-get", "rpm": "/usr/bin/dnf"} {
		want := []string{"/usr/bin/pkexec", "--disable-internal-agent", manager, "-y", "install", path}
		if cmd := linuxPackageInstallCommand(kind, path); !slices.Equal(cmd.Args, want) {
			t.Fatalf("%s install args = %q", kind, cmd.Args)
		}
	}
	for code, message := range map[int]string{0: "", 126: "已取消管理员授权", 127: "无法获得管理员授权", 42: "系统包管理器安装失败"} {
		cmd := exec.Command("/bin/sh", "-c", fmt.Sprintf("echo fixture >&2; exit %d", code))
		dir := t.TempDir()
		err := runLinuxPackageInstall(cmd, dir)
		if (message == "" && err != nil) || (message != "" && (err == nil || !strings.Contains(err.Error(), message))) {
			t.Fatalf("exit code %d returned %v", code, err)
		}
		if log, err := os.ReadFile(filepath.Join(dir, "install.log")); err != nil || string(log) != "fixture\n" {
			t.Fatalf("installer log = %q, %v", log, err)
		}
	}
}
