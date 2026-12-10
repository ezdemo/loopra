package controller

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"strings"
	"unicode/utf8"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/service"
	"github.com/ezdemo/looprax/internal/service/session"
)

func (s *Controller) officeFilesRoot(name string) (*os.Root, error) {
	if !s.officeExpert() || jsonl.OfficeDir(s.home, s.agent.App(), name) == "" {
		return nil, fs.ErrInvalid
	}
	return s.sessionFiles().OpenOfficeFiles(name)
}

func (s *Controller) officeFiles(w http.ResponseWriter, r *http.Request) {
	root, err := s.officeFilesRoot(r.PathValue("name"))
	if err != nil {
		// The first message can reach the UI just before it creates the directory.
		if errors.Is(err, fs.ErrNotExist) && r.URL.Query().Get("path") == "" {
			writeOK(w, http.StatusOK, []model.FileEntry{})
			return
		}
		writeFail(w, http.StatusNotFound, "办公会话文件夹不存在")
		return
	}
	defer root.Close()
	query := r.URL.Query()
	path := query.Get("path")
	if path == "" {
		path = "."
	}
	entries, err := session.OfficeFiles(root, path, query.Get("query"))
	if err != nil {
		writeFail(w, http.StatusBadRequest, "无法读取此目录")
		return
	}
	writeOK(w, http.StatusOK, entries)
}

func (s *Controller) officeFile(w http.ResponseWriter, r *http.Request) {
	root, err := s.officeFilesRoot(r.PathValue("name"))
	if err != nil {
		writeFail(w, http.StatusNotFound, "办公会话文件夹不存在")
		return
	}
	defer root.Close()
	query := r.URL.Query()
	path := query.Get("path")
	info, err := session.OfficeFileInfo(root, path)
	if err != nil || !info.Mode().IsRegular() {
		writeFail(w, http.StatusNotFound, "文件不存在")
		return
	}
	file, err := root.Open(path)
	if err != nil {
		writeFail(w, http.StatusNotFound, "文件不可读取")
		return
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		writeFail(w, http.StatusNotFound, "文件不可读取")
		return
	}
	name := path[strings.LastIndex(path, "/")+1:]
	if query.Get("raw") == "1" {
		mimeType := service.PreviewMimeType(name)
		if mimeType == "" {
			writeFail(w, http.StatusBadRequest, "不支持预览的文件格式")
			return
		}
		w.Header().Set("Content-Type", mimeType)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "private, no-store")
		http.ServeContent(w, r, name, info.ModTime(), file)
		return
	}
	if query.Get("download") == "1" {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		http.ServeContent(w, r, name, info.ModTime(), file)
		return
	}
	const previewLimit = 1 << 20
	result := map[string]any{"exists": true, "content": nil}
	if info.Size() <= previewLimit {
		data, err := io.ReadAll(io.LimitReader(file, previewLimit+1))
		if err != nil {
			writeFail(w, http.StatusInternalServerError, "文件不可读取")
			return
		}
		if len(data) <= previewLimit && utf8.Valid(data) && bytes.IndexByte(data, 0) == -1 && strings.HasPrefix(http.DetectContentType(data), "text/") {
			result["content"] = string(data)
		}
	}
	writeOK(w, http.StatusOK, result)
}
