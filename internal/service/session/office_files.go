package session

import (
	"io/fs"
	"os"
	"slices"
	"strings"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/model"
)

func (s *Store) OpenOfficeFiles(name string) (*os.Root, error) {
	dir := jsonl.OfficeDir(s.home, s.app, name)
	if dir == "" {
		return nil, fs.ErrNotExist
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fs.ErrInvalid
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	opened, err := root.Stat(".")
	if err != nil || !os.SameFile(info, opened) {
		_ = root.Close()
		return nil, fs.ErrNotExist
	}
	return root, nil
}

// OfficeFileInfo checks each path component so the browser never follows a
// symlink into the private session records or another directory.
func OfficeFileInfo(root *os.Root, path string) (fs.FileInfo, error) {
	if !fs.ValidPath(path) || strings.Contains(path, "\\") {
		return nil, fs.ErrInvalid
	}
	if path == "." {
		return root.Stat(".")
	}
	var prefix string
	var info fs.FileInfo
	for _, part := range strings.Split(path, "/") {
		if strings.EqualFold(strings.TrimRight(part, " ."), jsonl.OfficeStateDir) {
			return nil, fs.ErrNotExist
		}
		if prefix != "" {
			prefix += "/"
		}
		prefix += part
		var err error
		info, err = root.Lstat(prefix)
		if err != nil {
			return nil, err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return nil, fs.ErrNotExist
		}
	}
	return info, nil
}

func OfficeFiles(root *os.Root, path, query string) ([]model.FileEntry, error) {
	out := []model.FileEntry{}
	query = strings.ToLower(strings.TrimSpace(query))
	if query != "" {
		err := fs.WalkDir(root.FS(), ".", func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if entry.IsDir() {
				if strings.EqualFold(entry.Name(), jsonl.OfficeStateDir) || strings.Count(path, "/") >= 15 {
					return fs.SkipDir
				}
			} else if entry.Type().IsRegular() && strings.Contains(strings.ToLower(path), query) {
				out = append(out, model.FileEntry{Name: entry.Name(), Path: path})
				if len(out) == 100 {
					return fs.SkipAll
				}
			}
			return nil
		})
		return out, err
	}
	if _, err := OfficeFileInfo(root, path); err != nil {
		return nil, err
	}
	entries, err := fs.ReadDir(root.FS(), path)
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(entries, func(a, b fs.DirEntry) int {
		if a.IsDir() != b.IsDir() {
			if a.IsDir() {
				return -1
			}
			return 1
		}
		return strings.Compare(strings.ToLower(a.Name()), strings.ToLower(b.Name()))
	})
	for _, entry := range entries {
		if strings.EqualFold(entry.Name(), jsonl.OfficeStateDir) || (!entry.IsDir() && !entry.Type().IsRegular()) {
			continue
		}
		child := entry.Name()
		if path != "." {
			child = path + "/" + child
		}
		out = append(out, model.FileEntry{Name: entry.Name(), Path: child, Directory: entry.IsDir()})
		if len(out) == 200 {
			break
		}
	}
	return out, nil
}
