package shellterm

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWindowsShellFallback(t *testing.T) {
	root := t.TempDir()
	t.Setenv("PATH", root)
	t.Setenv("ProgramFiles", root)
	t.Setenv("ProgramFiles(x86)", root)
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("SystemRoot", root)
	t.Setenv("COMSPEC", "")
	if _, err := resolveProfile(""); err == nil {
		t.Fatal("expected a missing shell error")
	}
	for _, tc := range []struct{ path, name string }{
		{"System32/cmd.exe", "cmd"},
		{"System32/WindowsPowerShell/v1.0/powershell.exe", "powershell"},
		{"PowerShell/7/pwsh.exe", "pwsh"},
	} {
		path := filepath.Join(root, tc.path)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0755); err != nil {
			t.Fatal(err)
		}
		shell, err := resolveProfile("")
		if err != nil || shell.ID != tc.name || shell.command[0] != path {
			t.Fatalf("expected %s, got %+v, %v", path, shell, err)
		}
	}
}

func TestWindowsPowerShellOutsidePath(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("ProgramFiles", dir)
	t.Setenv("COMSPEC", "")
	want := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if _, err := os.Stat(want); os.IsNotExist(err) {
		t.Skip("Windows PowerShell is not installed")
	}
	session, err := Open("windows-powershell", dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close(); waitForShellExit(t, session) })
	if session.Info().Shell != "powershell" {
		t.Fatalf("unexpected shell: %+v", session.Info())
	}
	if err := session.Write([]byte("[IO.File]::WriteAllText((Join-Path $pwd 'started.txt'), $PSHOME)\r")); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); {
		data, err := os.ReadFile(filepath.Join(dir, "started.txt"))
		if err == nil && strings.EqualFold(string(data), filepath.Dir(want)) {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("Windows PowerShell did not execute the command in the workspace")
}

func TestGitBashInWorkspace(t *testing.T) {
	if gitBash() == "" {
		t.Skip("Git Bash is not installed")
	}
	dir := t.TempDir()
	session, err := OpenWith("git-bash", dir, Options{Profile: "git-bash"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close(); waitForShellExit(t, session) })
	if err := session.Write([]byte("printf '%s' \"$BASH_VERSION\" > started.txt\r")); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); {
		data, err := os.ReadFile(filepath.Join(dir, "started.txt"))
		if err == nil && len(data) > 0 {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("Git Bash did not execute the command in the workspace")
}
