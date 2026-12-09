package localembedding

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestDownloadVerifiesWeights(t *testing.T) {
	content := "fake model weights"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, content)
	}))
	t.Cleanup(server.Close)
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
	model := artifact{server.URL, digest}
	var received bytes.Buffer
	if err := download(t.Context(), model, &received, int64(len(content)), nil); err != nil || received.String() != content {
		t.Fatalf("download = %q, %v", received.String(), err)
	}
	err := download(t.Context(), model, io.Discard, int64(len(content)+1), nil)
	if err == nil {
		t.Fatal("expected a truncated download to fail")
	}
	model.digest = ""
	if err := download(t.Context(), model, io.Discard, int64(len(content)), nil); err == nil {
		t.Fatal("expected a checksum mismatch to fail")
	}
}

func TestUnpackTarRestrictsPaths(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "runtime.tar.gz")
	writeArchive := func(name string, symlink bool) {
		t.Helper()
		f, err := os.Create(archive)
		if err != nil {
			t.Fatal(err)
		}
		g := gzip.NewWriter(f)
		w := tar.NewWriter(g)
		if err := w.WriteHeader(&tar.Header{Name: name, Typeflag: tar.TypeReg, Mode: 0o755, Size: 3}); err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte("app")); err != nil {
			t.Fatal(err)
		}
		if symlink {
			if err := w.WriteHeader(&tar.Header{Name: "lib/alias.so", Typeflag: tar.TypeSymlink, Linkname: "program.so"}); err != nil {
				t.Fatal(err)
			}
		}
		for _, closer := range []io.Closer{w, g, f} {
			if err := closer.Close(); err != nil {
				t.Fatal(err)
			}
		}
	}
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })
	writeArchive("../escape", false)
	if err := unpackTar(t.Context(), archive, root); err == nil {
		t.Fatal("expected escaping archive path to fail")
	}
	writeArchive("lib/program.so", runtime.GOOS != "windows")
	if err := unpackTar(t.Context(), archive, root); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" {
		if contents, err := root.ReadFile("lib/alias.so"); err != nil || string(contents) != "app" {
			t.Fatalf("library symlink = %q, %v", contents, err)
		}
	}
}
