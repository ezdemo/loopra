package localembedding

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

func (r *Runtime) Installed(m Model) bool {
	info, err := os.Stat(r.modelPath(m))
	return err == nil && info.Mode().IsRegular() && info.Size() == m.Bytes && runtimeExecutable(r.runtimeDir()) != ""
}

func (r *Runtime) modelPath(m Model) string {
	name := strings.NewReplacer("/", "--", "\\", "--").Replace(m.ID)
	return filepath.Join(r.dir, name+"-"+m.digest[:12]+".gguf")
}

func (r *Runtime) runtimeDir() string {
	return filepath.Join(r.dir, "llama-"+release)
}

func (r *Runtime) Install(ctx context.Context, m Model, progress func(int)) error {
	ctx, stop := r.requestContext(ctx)
	defer stop()
	if r.Installed(m) {
		return nil
	}
	archive, ok := runtimeArchive()
	if !ok {
		return errors.New("no runtime for this platform")
	}
	if err := os.MkdirAll(r.dir, 0o700); err != nil {
		return err
	}
	progress(-1)
	if runtimeExecutable(r.runtimeDir()) == "" {
		if err := r.installRuntime(ctx, archive); err != nil {
			return fmt.Errorf("prepare runtime: %w", err)
		}
	}
	file, err := os.CreateTemp(r.dir, ".weights-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = download(ctx, m.artifact, file, m.Bytes, progress)
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), r.modelPath(m))
}

func runtimeExecutable(dir string) string {
	name := "llama-server"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	for _, relative := range []string{name, filepath.Join("llama-"+release, name)} {
		path := filepath.Join(dir, relative)
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path
		}
	}
	return ""
}

func (r *Runtime) installRuntime(ctx context.Context, a artifact) error {
	stage, err := os.MkdirTemp(r.dir, ".runtime-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	archive, err := os.Create(filepath.Join(stage, "archive"))
	if err != nil {
		return err
	}
	err = download(ctx, a, archive, 0, nil)
	if err = errors.Join(err, archive.Close()); err != nil {
		return err
	}
	out := filepath.Join(stage, "unpacked")
	if err := os.Mkdir(out, 0o700); err != nil {
		return err
	}
	root, err := os.OpenRoot(out)
	if err != nil {
		return err
	}
	if strings.HasSuffix(a.url, ".zip") {
		err = unpackZip(ctx, archive.Name(), root)
	} else {
		err = unpackTar(ctx, archive.Name(), root)
	}
	if err = errors.Join(err, root.Close()); err != nil {
		return err
	}
	if runtimeExecutable(out) == "" {
		return errors.New("runtime executable missing from archive")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Rename(out, r.runtimeDir()); err != nil && runtimeExecutable(r.runtimeDir()) == "" {
		return err
	}
	return nil
}

// download writes to a temporary file. Callers only publish verified files.
func download(ctx context.Context, a artifact, dst *os.File, expected int64, progress func(int)) error {
	var failures []error
	for attempt, source := range a.sources() {
		if err := dst.Truncate(0); err != nil {
			return err
		}
		if _, err := dst.Seek(0, io.SeekStart); err != nil {
			return err
		}
		if attempt > 0 && progress != nil {
			progress(0)
		}
		err := downloadOne(ctx, source, a.digest, dst, expected, progress)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		failures = append(failures, fmt.Errorf("%s: %w", source, err))
	}
	return errors.Join(failures...)
}

func downloadOne(ctx context.Context, source, digest string, dst io.Writer, expected int64, progress func(int)) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("download failed: HTTP %d", res.StatusCode)
	}
	limit := expected
	if limit == 0 {
		limit = 200 << 20
	}
	hash := sha256.New()
	out := io.MultiWriter(dst, hash)
	var written int64
	last := -1
	buf := make([]byte, 128<<10)
	stream := io.LimitReader(res.Body, limit+1)
	for {
		n, readErr := stream.Read(buf)
		if n > 0 {
			if _, err := out.Write(buf[:n]); err != nil {
				return err
			}
			written += int64(n)
			if progress != nil && expected > 0 {
				percent := min(99, int(written*100/expected))
				if percent != last {
					progress(percent)
					last = percent
				}
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return readErr
		}
	}
	if written > limit || (expected > 0 && written != expected) || hex.EncodeToString(hash.Sum(nil)) != digest {
		return errors.New("invalid download size or checksum")
	}
	return ctx.Err()
}

func unpackZip(ctx context.Context, archive string, root *os.Root) error {
	z, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer z.Close()
	for _, f := range z.File {
		if err := ctx.Err(); err != nil {
			return err
		}
		if f.FileInfo().IsDir() {
			continue
		}
		if !f.Mode().IsRegular() {
			return fmt.Errorf("unsupported zip entry %q", f.Name)
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		err = writeArchiveFile(root, f.Name, rc, f.Mode())
		rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func unpackTar(ctx context.Context, archive string, root *os.Root) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	t := tar.NewReader(gz)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		entry, err := t.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		switch entry.Typeflag {
		case tar.TypeDir:
			continue
		case tar.TypeReg:
			if err := writeArchiveFile(root, entry.Name, t, entry.FileInfo().Mode()); err != nil {
				return err
			}
		case tar.TypeSymlink:
			// SONAME symlinks in the release point to versioned libraries in the same directory.
			if !filepath.IsLocal(entry.Name) || !filepath.IsLocal(entry.Linkname) || filepath.Base(entry.Linkname) != entry.Linkname {
				return errors.New("invalid library symlink")
			}
			if err := root.MkdirAll(filepath.Dir(entry.Name), 0o700); err != nil {
				return err
			}
			if err := root.Symlink(entry.Linkname, entry.Name); err != nil {
				return err
			}
		default:
			return fmt.Errorf("unsupported tar entry %q", entry.Name)
		}
	}
}

func writeArchiveFile(root *os.Root, name string, source io.Reader, mode os.FileMode) error {
	if !filepath.IsLocal(name) {
		return errors.New("invalid archive path")
	}
	if err := root.MkdirAll(filepath.Dir(name), 0o700); err != nil {
		return err
	}
	f, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600|mode&0o100)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, source)
	return errors.Join(err, f.Close())
}
