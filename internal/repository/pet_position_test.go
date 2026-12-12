package repository

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPetPositionPreservesUnreadableData(t *testing.T) {
	path := filepath.Join(t.TempDir(), "position.json")
	for _, raw := range []string{`{"scale":`, "null"} {
		if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := UpdatePetPosition(path, func(doc map[string]any) {
			doc["desktopX"] = 100
		}); err == nil {
			t.Fatal("invalid position accepted")
		}
		if data, err := os.ReadFile(path); err != nil || string(data) != raw {
			t.Fatalf("position after failed update: %q, %v", data, err)
		}
	}
}
