//go:build !windows

package desktop

import (
	"context"
	"os/exec"
	"runtime"
)

// OpenFile hands a validated absolute file path to the system file association.
func OpenFile(ctx context.Context, path string) error {
	command := "xdg-open"
	if runtime.GOOS == "darwin" {
		command = "open"
	}
	return exec.CommandContext(ctx, command, path).Run()
}
