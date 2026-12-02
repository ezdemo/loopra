//go:build linux

package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeFileURI(t *testing.T) {
	for _, tc := range []struct{ uri, want string }{
		{"file:///tmp/a%20b.png", "/tmp/a b.png"},
		{"file://localhost/tmp/%E4%B8%AD%E6%96%87.txt", "/tmp/中文.txt"},
		{"https://example.com/a.png", ""},
		{"file://server/share/a.png", ""},
		{"file://user@localhost/tmp/a.png", ""},
		{"file:relative.txt", ""},
		{"file:///tmp/a.png?", ""},
		{"file:///tmp/a.png?query=1", ""},
		{"file:///tmp/a.png#fragment", ""},
		{"file:///tmp/a%00.png", ""},
		{"# comment", ""},
	} {
		if got := nativeFileURI(tc.uri); got != tc.want {
			t.Errorf("nativeFileURI(%q) = %q, want %q", tc.uri, got, tc.want)
		}
	}
}

func TestReadNativeAttachmentsPreservesValidFilesAndReportsFailures(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "说明.txt")
	if err := os.WriteFile(path, []byte("hello 中文"), 0600); err != nil {
		t.Fatal(err)
	}
	var results []nativeAttachmentResult
	if err := sendNativeAttachments(context.Background(), []string{path, filepath.Join(dir, "missing"), dir}, func(result nativeAttachmentResult) error {
		results = append(results, result)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(results) != 3 || results[1].Error == "" || results[2].Error == "" {
		t.Fatalf("results = %#v", results)
	}
	file := results[0].File
	if file == nil || file.Name != "说明.txt" || string(file.Data) != "hello 中文" || !strings.HasPrefix(file.Type, "text/plain") {
		t.Fatalf("file = %#v", file)
	}
	data, err := json.Marshal(file)
	if err != nil || !strings.Contains(string(data), `"data":"aGVsbG8g5Lit5paH"`) {
		t.Fatalf("IPC must encode file data as base64: %s, %v", data, err)
	}
}

func TestNativeAttachmentsLimitFileCountAndSize(t *testing.T) {
	failSend := func(nativeAttachmentResult) error { t.Fatal("unexpected file result"); return nil }
	if err := sendNativeAttachments(context.Background(), make([]string, maxNativeFiles+1), failSend); err == nil {
		t.Fatal("oversized batch accepted")
	}
	path := filepath.Join(t.TempDir(), "large.txt")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	truncateErr := file.Truncate(maxNativeFileSize + 1)
	closeErr := file.Close()
	if truncateErr != nil || closeErr != nil {
		t.Fatalf("create oversized fixture: %v, %v", truncateErr, closeErr)
	}
	if _, err := readNativeAttachment(path); err == nil {
		t.Fatal("oversized file accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := sendNativeAttachments(ctx, []string{path}, failSend); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled batch = %v", err)
	}
}

func TestAttachmentServiceRejectsCallsWithoutDesktopPage(t *testing.T) {
	s := &attachmentService{bridge: &Attachments{}}
	if _, err := s.ReadClipboardImage(context.Background()); err == nil {
		t.Fatal("clipboard call without a desktop caller accepted")
	}
	if err := s.ReadDroppedFiles(context.Background(), "/tmp/arbitrary-path", nil); err == nil {
		t.Fatal("file call without a desktop caller accepted")
	}
}
