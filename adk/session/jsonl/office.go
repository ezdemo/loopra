package jsonl

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// NewOfficeID reserves a random ID in the expert's namespace. Draft settings
// can use this ID before any working directory exists.
func NewOfficeID(app string) (string, error) {
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	return officePrefix(app) + hex.EncodeToString(random[:]), nil
}

func officePrefix(app string) string {
	sum := sha256.Sum256([]byte(app))
	return "office-" + hex.EncodeToString(sum[:8]) + "-"
}

// OfficeDir returns the path reserved for a new-format office session. The
// complete ID must match the expert so another workspace cannot address it.
func OfficeDir(home, app, id string) string {
	random, ok := strings.CutPrefix(id, officePrefix(app))
	if !ok || len(random) != 32 {
		return ""
	}
	if _, err := hex.DecodeString(random); err != nil || strings.ToLower(random) != random {
		return ""
	}
	return filepath.Join(home, "work", id)
}

const OfficeStateDir = ".loopra"

func RecordsDir(home, app string) string {
	return filepath.Join(home, "workspace", SanitizeName(app), "sessions")
}

// RecordPath is shared by the event store and the HTTP sidecar reader.
func RecordPath(home, app, id, suffix string) string {
	dir := RecordsDir(home, app)
	if office := OfficeDir(home, app, id); office != "" {
		dir = filepath.Join(office, OfficeStateDir)
	}
	return filepath.Join(dir, SanitizeName(id)+suffix)
}

func OfficeRecordPaths(home, app, suffix string) ([]string, error) {
	if !strings.HasPrefix(app, "agent_") {
		return nil, nil
	}
	entries, err := os.ReadDir(filepath.Join(home, "work"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, entry := range entries {
		id := entry.Name()
		if entry.IsDir() && OfficeDir(home, app, id) != "" {
			path := RecordPath(home, app, id, suffix)
			info, err := os.Lstat(path)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				return nil, err
			}
			if info.Mode().IsRegular() {
				paths = append(paths, path)
			}
		}
	}
	return paths, nil
}
