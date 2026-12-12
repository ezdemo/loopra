package controller

import (
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/ezdemo/looprax/internal/infrastructure/fsutil"
	"github.com/ezdemo/looprax/internal/service"
	"github.com/ezdemo/looprax/internal/service/session"
)

func (s *Controller) filesDeepController(w http.ResponseWriter, r *http.Request) {
	switch {
	case strings.HasSuffix(r.URL.Path, "/image"):
		s.filesImage(w, r)
	case strings.HasSuffix(r.URL.Path, "/media"):
		s.filesMedia(w, r)
	case strings.HasSuffix(r.URL.Path, "/raw"):
		s.filesRaw(w, r)
	case strings.HasSuffix(r.URL.Path, "/search"):
		s.filesSearch(w, r)
	case strings.HasSuffix(r.URL.Path, "/delete") && r.Method == http.MethodDelete:
		s.filesDelete(w, r)
	default:
		writeFail(w, http.StatusNotFound, "未找到路径")
	}
}

func (s *Controller) resolveAssetRoot(r *http.Request, path string) (string, string) {
	root := s.workspaceRoot()
	// 普通会话直接使用项目根目录，避免每次请求都触发 Git 状态扫描。
	if session := r.URL.Query().Get("sessionName"); session != "" && !filepath.IsAbs(path) && s.sessionMetaRead(session)["worktreeMode"] == true {
		env := s.resolveEnvironment(session)
		if env.Current == "" {
			return "", "当前环境不可用：" + env.Message
		}
		root = env.Current
	}
	return root, ""
}

func (s *Controller) filesImage(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		writeFail(w, http.StatusBadRequest, "path 参数必填")
		return
	}
	root, errMsg := s.resolveAssetRoot(r, path)
	if errMsg != "" {
		writeFail(w, http.StatusBadRequest, errMsg)
		return
	}
	data, mimeType, err := s.files.Image(root, path)
	if err != nil {
		writeFail(w, http.StatusBadRequest, err.Error())
		return
	}
	download := r.URL.Query().Get("download") == "1"
	if !download {
		if rawWidth := strings.TrimSpace(r.URL.Query().Get("w")); rawWidth != "" {
			if maxEdge, parseErr := strconv.Atoi(rawWidth); parseErr == nil && maxEdge > 0 {
				var resized bool
				data, mimeType, resized = service.ResizeImageThumbnail(data, mimeType, maxEdge)
				if resized {
					w.Header().Set("X-Loopra-Image-Resized", "1")
				}
			}
		}
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	if download {
		filename := filepath.Base(strings.ReplaceAll(path, "\\", "/"))
		if disposition := mime.FormatMediaType("attachment", map[string]string{"filename": filename}); disposition != "" {
			w.Header().Set("Content-Disposition", disposition)
		}
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func (s *Controller) filesMedia(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		writeFail(w, http.StatusBadRequest, "path 参数必填")
		return
	}
	root, errMsg := s.resolveAssetRoot(r, path)
	if errMsg != "" {
		writeFail(w, http.StatusBadRequest, errMsg)
		return
	}
	file, info, mimeType, err := s.files.Media(root, path)
	if err != nil {
		writeFail(w, http.StatusBadRequest, err.Error())
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Query().Get("download") == "1" {
		if disposition := mime.FormatMediaType("attachment", map[string]string{"filename": info.Name()}); disposition != "" {
			w.Header().Set("Content-Disposition", disposition)
		}
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}

func setRawPreviewHeaders(w http.ResponseWriter, mimeType, cacheControl string) {
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", cacheControl)
	if mimeType == "image/svg+xml" {
		w.Header().Set("Content-Security-Policy", "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
	}
}

func (s *Controller) filesRaw(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		writeFail(w, http.StatusBadRequest, "path 参数必填")
		return
	}
	root, errMsg := s.resolveAssetRoot(r, path)
	if errMsg != "" {
		writeFail(w, http.StatusBadRequest, errMsg)
		return
	}
	file, info, mimeType, err := s.files.Raw(root, path)
	if err != nil {
		writeFail(w, http.StatusBadRequest, err.Error())
		return
	}
	defer file.Close()
	setRawPreviewHeaders(w, mimeType, "no-store")
	if r.URL.Query().Get("download") == "1" {
		if disposition := mime.FormatMediaType("attachment", map[string]string{"filename": info.Name()}); disposition != "" {
			w.Header().Set("Content-Disposition", disposition)
		}
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}

func (s *Controller) filesOpen(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	path := query.Get("path")
	if path == "" {
		writeFail(w, http.StatusBadRequest, "path 参数必填")
		return
	}
	var root string
	if s.officeExpert() {
		dir, err := s.officeFilesRoot(query.Get("sessionName"))
		if err != nil {
			writeFail(w, http.StatusNotFound, "办公会话文件夹不存在")
			return
		}
		defer dir.Close()
		info, err := session.OfficeFileInfo(dir, path)
		if err != nil || !info.Mode().IsRegular() {
			writeFail(w, http.StatusNotFound, "文件不存在")
			return
		}
		root = dir.Name()
	} else {
		var errMsg string
		root, errMsg = s.resolveAssetRoot(r, path)
		if errMsg != "" {
			writeFail(w, http.StatusBadRequest, errMsg)
			return
		}
	}
	if err := s.files.OpenExternal(r.Context(), root, path); err != nil {
		writeFailReason(w, http.StatusBadRequest, err.Error(), "file_open_failed")
		return
	}
	writeOK(w, http.StatusOK, true)
}

func (s *Controller) filesSearch(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if query == "" {
		query = r.URL.Query().Get("q")
	}
	writeOK(w, http.StatusOK, s.files.Search(s.workspaceRoot(), query))
}

func (s *Controller) filesDelete(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string `json:"path"`
	}
	body.Path = r.URL.Query().Get("path")
	if body.Path == "" && r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	if body.Path == "" {
		writeFail(w, http.StatusBadRequest, "path 必填")
		return
	}
	if err := s.files.Delete(s.workspaceRoot(), body.Path); err != nil {
		switch {
		case errors.Is(err, fsutil.ErrInvalidPath):
			writeFail(w, http.StatusBadRequest, "Invalid path")
		case errors.Is(err, service.ErrWorkspaceRoot):
			writeFail(w, http.StatusBadRequest, err.Error())
		default:
			writeFail(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	writeOK(w, http.StatusOK, "已删除")
}

func (s *Controller) filesTree(w http.ResponseWriter, r *http.Request) {
	entries, err := s.files.Tree(s.workspaceRoot(), r.URL.Query().Get("path"))
	if err != nil {
		if errors.Is(err, fsutil.ErrInvalidPath) {
			writeFail(w, http.StatusBadRequest, "无效的文件路径")
		} else {
			writeFail(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	writeOK(w, http.StatusOK, entries)
}
