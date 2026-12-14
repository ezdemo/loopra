package shellterm

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"github.com/ezdemo/looprax/internal/infrastructure/shellenv"
)

// Profile exposes only a stable choice, never executable paths or arguments.
type Profile struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	command []string
	env     []string
}

// Profiles returns the default first. An empty command preserves the Unix login shell.
func Profiles() []Profile {
	if runtime.GOOS != "windows" {
		name := shellName()
		profiles := []Profile{{ID: "login", Label: name}}
		for _, id := range []string{"bash", "zsh", "fish", "sh", "pwsh"} {
			if id == name {
				continue
			}
			if path, err := exec.LookPath(id); err == nil {
				profiles = append(profiles, Profile{ID: id, Label: id, command: []string{path}})
			}
		}
		return profiles
	}
	profiles := []Profile{}
	for _, item := range []struct{ id, label, exe string }{
		{"pwsh", "PowerShell 7", "pwsh.exe"},
		{"powershell", "Windows PowerShell", "powershell.exe"},
		{"cmd", "CMD", "cmd.exe"},
	} {
		path, err := shellenv.LookPath(item.exe)
		if err != nil && item.id == "cmd" && os.Getenv("COMSPEC") != "" {
			path, err = exec.LookPath(os.Getenv("COMSPEC"))
		}
		if err == nil {
			profiles = append(profiles, Profile{ID: item.id, Label: item.label, command: []string{path}})
		}
	}
	if bash := gitBash(); bash != "" {
		// git-bash.exe opens a separate window. Keep the login shell in the project directory.
		profiles = append(profiles, Profile{ID: "git-bash", Label: "Git Bash", command: []string{bash, "--login", "-i"}, env: []string{"CHERE_INVOKING=1"}})
	}
	return profiles
}

func gitBash() string {
	var roots []string
	if git, err := exec.LookPath("git.exe"); err == nil {
		roots = append(roots, filepath.Dir(filepath.Dir(git)))
	}
	if launcher, err := exec.LookPath("git-bash.exe"); err == nil {
		roots = append(roots, filepath.Dir(launcher))
	}
	for _, key := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
		root := os.Getenv(key)
		if key == "LOCALAPPDATA" {
			root = filepath.Join(root, "Programs")
		}
		roots = append(roots, filepath.Join(root, "Git"))
	}
	for _, root := range roots {
		if !filepath.IsAbs(root) {
			continue
		}
		if bash, err := exec.LookPath(filepath.Join(root, "bin", "bash.exe")); err == nil {
			return bash
		}
	}
	return ""
}

func resolveProfile(id string) (Profile, error) {
	for _, profile := range Profiles() {
		if id == "" || id == profile.ID {
			return profile, nil
		}
	}
	if id != "" {
		return Profile{}, fmt.Errorf("所选终端不可用，请重新打开终端面板并选择其他终端")
	}
	return Profile{}, fmt.Errorf("未找到可用的终端，请检查 PATH 和系统安装目录")
}

func shellName() string {
	shell := os.Getenv("SHELL")
	if shell == "" {
		if runtime.GOOS == "darwin" {
			return "zsh"
		}
		return "sh"
	}
	return filepath.Base(shell)
}
