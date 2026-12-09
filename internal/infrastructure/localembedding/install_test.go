package localembedding

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

func TestDownloadVerifiesWeights(t *testing.T) {
	content := "fake model weights"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, content)
	}))
	t.Cleanup(server.Close)
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
	model := artifact{url: server.URL, digest: digest}
	file, err := os.CreateTemp(t.TempDir(), "weights-")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := download(t.Context(), model, file, int64(len(content)), nil); err != nil {
		t.Fatalf("download = %v", err)
	}
	received, err := os.ReadFile(file.Name())
	if err != nil || string(received) != content {
		t.Fatalf("downloaded content = %q, %v", received, err)
	}
	if err := download(t.Context(), model, file, int64(len(content)+1), nil); err == nil {
		t.Fatal("expected a truncated download to fail")
	}
	model.digest = ""
	if err := download(t.Context(), model, file, int64(len(content)), nil); err == nil {
		t.Fatal("expected a checksum mismatch to fail")
	}
}

func TestDownloadFallsBackAfterMirrorChecksumFailure(t *testing.T) {
	content := "fake model weights"
	var order []string
	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		order = append(order, "mirror")
		_, _ = io.WriteString(w, strings.Repeat("x", len(content)))
	}))
	official := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		order = append(order, "official")
		_, _ = io.WriteString(w, content)
	}))
	t.Cleanup(mirror.Close)
	t.Cleanup(official.Close)
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
	file, err := os.CreateTemp(t.TempDir(), "weights-")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	model := artifact{url: official.URL, mirror: mirror.URL, digest: digest}
	if err := download(t.Context(), model, file, int64(len(content)), nil); err != nil {
		t.Fatalf("download = %v", err)
	}
	if !slices.Equal(order, []string{"mirror", "official"}) {
		t.Fatalf("download order = %v", order)
	}
	received, err := os.ReadFile(file.Name())
	if err != nil || string(received) != content {
		t.Fatalf("downloaded content = %q, %v", received, err)
	}
}

func TestArtifactSourcesDirectOverride(t *testing.T) {
	t.Setenv(downloadSourceEnv, "direct")
	sources := (artifact{url: "official", mirror: "mirror"}).sources()
	if !slices.Equal(sources, []string{"official"}) {
		t.Fatalf("sources = %v", sources)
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
