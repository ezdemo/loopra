package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"github.com/ezdemo/looprax/internal/infrastructure/desktop"
	"github.com/ezdemo/looprax/internal/infrastructure/fsutil"
	"github.com/ezdemo/looprax/internal/infrastructure/gitops"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/model"
)

var ErrWorkspaceRoot = errors.New("无法删除项目根目录")

type FileService struct{}

func NewFileService() *FileService { return &FileService{} }

func (s *FileService) Tree(root, relative string) ([]model.FileEntry, error) {
	dir, err := fsutil.SafeJoin(root, relative)
	if err != nil {
		return nil, fsutil.ErrInvalidPath
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].IsDir() != entries[j].IsDir() {
			return entries[i].IsDir()
		}
		return strings.ToLower(entries[i].Name()) < strings.ToLower(entries[j].Name())
	})
	out := []model.FileEntry{}
	for _, entry := range entries {
		rel := filepath.Join(relative, entry.Name())
		if _, err := fsutil.SafeJoin(root, rel); err != nil {
			continue
		}
		out = append(out, model.FileEntry{Name: entry.Name(), Path: filepath.ToSlash(rel), Directory: entry.IsDir()})
		if len(out) >= 200 {
			break
		}
	}
	return out, nil
}

func (s *FileService) Search(root, query string) []model.FileEntry {
	query = strings.ToLower(strings.TrimSpace(query))
	hits := []model.FileEntry{}
	filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		if entry.IsDir() {
			if path != root && (slices.Contains([]string{".git", "node_modules", "target", "dist", "build", ".idea"}, entry.Name()) || len(strings.Split(rel, string(filepath.Separator))) >= 16) {
				return filepath.SkipDir
			}
			return nil
		}
		if len(hits) >= 100 {
			return filepath.SkipAll
		}
		if info, err := entry.Info(); err != nil || !info.Mode().IsRegular() {
			return nil
		}
		if _, err := fsutil.SafeJoin(root, rel); err != nil {
			return nil
		}
		if strings.Contains(strings.ToLower(filepath.ToSlash(rel)), query) {
			hits = append(hits, model.FileEntry{Name: entry.Name(), Path: filepath.ToSlash(rel)})
		}
		return nil
	})
	sort.Slice(hits, func(i, j int) bool {
		a, b := hits[i], hits[j]
		as, bs := strings.HasPrefix(strings.ToLower(a.Name), query), strings.HasPrefix(strings.ToLower(b.Name), query)
		if as != bs {
			return as
		}
		return strings.ToLower(a.Path) < strings.ToLower(b.Path)
	})
	return hits
}

func (s *FileService) Delete(root, relative string) error {
	abs, err := fsutil.SafeJoin(root, relative)
	if err != nil {
		return fsutil.ErrInvalidPath
	}
	if gitops.SamePath(abs, root) {
		return ErrWorkspaceRoot
	}
	return os.RemoveAll(abs)
}

func (s *FileService) Image(root, path string) ([]byte, string, error) {
	abs := path
	if !filepath.IsAbs(path) {
		var err error
		abs, err = fsutil.SafeJoin(root, path)
		if err != nil {
			return nil, "", errors.New("Invalid path")
		}
	}
	file, err := os.Open(abs)
	if err != nil {
		return nil, "", errors.New("图片不存在或不可读取")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, "", errors.New("图片路径必须是普通文件")
	}
	if info.Size() > 5<<20 {
		return nil, "", errors.New("图片超过 5 MiB")
	}
	data, err := io.ReadAll(io.LimitReader(file, (5<<20)+1))
	if err != nil || len(data) > 5<<20 {
		return nil, "", errors.New("图片不存在或超过 5 MiB")
	}
	mime := http.DetectContentType(data)
	if !slices.Contains([]string{"image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/x-ms-bmp", "image/avif"}, mime) {
		return nil, "", errors.New("不支持的图片格式")
	}
	return data, mime, nil
}

var mediaExtensions = map[string]string{
	".mp4":  "video/mp4",
	".m4v":  "video/mp4",
	".webm": "video/webm",
	".mov":  "video/quicktime",
	".ogv":  "video/ogg",
	".mkv":  "video/x-matroska",
	".mp3":  "audio/mpeg",
	".wav":  "audio/wav",
	".ogg":  "audio/ogg",
	".oga":  "audio/ogg",
	".m4a":  "audio/mp4",
	".aac":  "audio/aac",
	".flac": "audio/flac",
	".opus": "audio/opus",
	".weba": "audio/webm",
}

var previewImageExtensions = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".bmp":  "image/bmp",
	".avif": "image/avif",
}

var documentExtensions = map[string]string{
	".pdf":  "application/pdf",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

var staticAssetExtensions = map[string]string{
	".svg":   "image/svg+xml",
	".vtt":   "text/vtt",
	".woff":  "font/woff",
	".woff2": "font/woff2",
	".ttf":   "font/ttf",
	".otf":   "font/otf",
}

// PreviewMimeType returns the inline browser type for formats the workbench can
// preview directly or reference from a sandboxed HTML preview. HTML itself is
// intentionally excluded.
func PreviewMimeType(path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	if mimeType := mediaExtensions[ext]; mimeType != "" {
		return mimeType
	}
	if mimeType := previewImageExtensions[ext]; mimeType != "" {
		return mimeType
	}
	if mimeType := documentExtensions[ext]; mimeType != "" {
		return mimeType
	}
	return staticAssetExtensions[ext]
}

func externalFilePath(root, path string) (string, error) {
	// Opening a file invokes its OS association. Never pass through absolute
	// preview links, shell commands, or a symlink's unchecked target extension.
	if !filepath.IsLocal(path) || strings.Contains(path, ":") {
		return "", fsutil.ErrInvalidPath
	}
	abs, err := fsutil.SafeJoin(root, path)
	if err != nil {
		return "", fsutil.ErrInvalidPath
	}
	ext := strings.ToLower(filepath.Ext(abs))
	switch ext {
	case ".md", ".markdown", ".html", ".htm", ".xhtml", ".txt", ".csv", ".svg":
	default:
		if previewImageExtensions[ext] == "" && mediaExtensions[ext] == "" && documentExtensions[ext] == "" {
			return "", errors.New("不支持用外部应用打开此文件类型")
		}
	}
	info, err := os.Stat(abs)
	if err != nil || !info.Mode().IsRegular() {
		return "", errors.New("文件不存在或不是普通文件")
	}
	return abs, nil
}

func (s *FileService) OpenExternal(ctx context.Context, root, path string) error {
	abs, err := externalFilePath(root, path)
	if err != nil {
		return err
	}
	if err := desktop.OpenFile(ctx, abs); err != nil {
		logging.Warnf("files", "open external: %v", err)
		return errors.New("无法打开文件，请检查系统默认应用")
	}
	return nil
}

func openPreviewFile(root, path string, extensions map[string]string, missing, unsupported string) (*os.File, os.FileInfo, string, error) {
	abs := path
	if !filepath.IsAbs(path) {
		var err error
		abs, err = fsutil.SafeJoin(root, path)
		if err != nil {
			return nil, nil, "", errors.New("Invalid path")
		}
	}
	ext := strings.ToLower(filepath.Ext(abs))
	mimeType, ok := extensions[ext]
	if !ok {
		return nil, nil, "", errors.New(unsupported)
	}
	file, err := os.Open(abs)
	if err != nil {
		return nil, nil, "", errors.New(missing)
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		return nil, nil, "", errors.New("文件路径必须是普通文件")
	}
	return file, info, mimeType, nil
}

func (s *FileService) Media(root, path string) (*os.File, os.FileInfo, string, error) {
	return openPreviewFile(root, path, mediaExtensions, "音视频文件不存在或不可读取", "不支持的音视频格式")
}

func (s *FileService) Raw(root, path string) (*os.File, os.FileInfo, string, error) {
	abs := path
	if !filepath.IsAbs(path) {
		var err error
		abs, err = fsutil.SafeJoin(root, path)
		if err != nil {
			return nil, nil, "", errors.New("Invalid path")
		}
	}
	mimeType := PreviewMimeType(abs)
	if mimeType == "" {
		return nil, nil, "", errors.New("不支持预览的文件格式")
	}
	file, err := os.Open(abs)
	if err != nil {
		return nil, nil, "", errors.New("文件不存在或不可读取")
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		file.Close()
		return nil, nil, "", errors.New("文件路径必须是普通文件")
	}
	return file, info, mimeType, nil
}
