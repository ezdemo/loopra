package controller

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
)

func (s *Controller) officeExpert() bool {
	return s.agent != nil && s.profile != nil && s.chatScoped()
}

func (s *Controller) materializeOffice(name string) (string, error) {
	s.state.files.Lock()
	defer s.state.files.Unlock()
	return s.sessionFiles().MaterializeOffice(name)
}

func (s *Controller) officeAttachment(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	filename := r.URL.Query().Get("name")
	if !s.officeExpert() || jsonl.OfficeDir(s.home, s.agent.App(), name) == "" {
		writeFail(w, http.StatusBadRequest, "无效的办公会话")
		return
	}
	if !filepath.IsLocal(filename) || filepath.Base(filename) != filename ||
		strings.ContainsAny(filename, `<>:"/\|?*`) || strings.TrimSpace(filename) != filename ||
		strings.HasSuffix(filename, ".") || strings.IndexFunc(filename, unicode.IsControl) >= 0 || len(filename) > 255 {
		writeFail(w, http.StatusBadRequest, "附件文件名无效")
		return
	}
	payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 30<<20))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			writeFail(w, http.StatusRequestEntityTooLarge, "附件超过 30 MB")
		} else {
			writeFail(w, http.StatusBadRequest, "读取附件失败")
		}
		return
	}
	if r.Context().Err() != nil {
		return
	}
	dir, err := s.materializeOffice(name)
	if err != nil {
		logging.Errorf("office", "prepare attachments: %v", err)
		writeFail(w, http.StatusInternalServerError, "无法创建办公会话文件夹")
		return
	}
	path, err := s.saveOfficeAttachment(dir, filename, payload)
	if err != nil {
		logging.Errorf("office", "save attachment: %v", err)
		writeFail(w, http.StatusInternalServerError, "无法保存办公附件")
		return
	}
	writeOK(w, http.StatusOK, map[string]string{"path": filepath.ToSlash(path)})
}

func (s *Controller) saveOfficeAttachment(dir, name string, data []byte) (string, error) {
	s.state.files.Lock()
	defer s.state.files.Unlock()
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	digest := sha256.Sum256(data)
	folder := filepath.Join("附件", hex.EncodeToString(digest[:]))
	if err := root.MkdirAll(folder, 0o700); err != nil {
		return "", err
	}
	path := filepath.Join(folder, name)
	file, err := root.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		info, err := root.Lstat(path)
		if err != nil {
			return "", err
		}
		if info.Mode().IsRegular() && info.Size() == int64(len(data)) {
			stored, err := root.ReadFile(path)
			if err == nil && bytes.Equal(stored, data) {
				return path, nil
			}
		}
		// A local edit may have changed the earlier copy. Preserve it and
		// save the newly uploaded original with a fresh directory name.
		folder += "-" + newUUIDv4()
		if err := root.Mkdir(folder, 0o700); err != nil {
			return "", err
		}
		path = filepath.Join(folder, name)
		file, err = root.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	}
	if err != nil {
		return "", err
	}
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		_ = root.Remove(path)
		return "", err
	}
	return path, nil
}

func (s *Controller) openOfficeFolder(w http.ResponseWriter, r *http.Request) {
	if !s.officeExpert() {
		writeFail(w, http.StatusNotFound, "办公会话文件夹不存在")
		return
	}
	dir := jsonl.OfficeDir(s.home, s.agent.App(), r.PathValue("name"))
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		writeFail(w, http.StatusNotFound, "办公会话文件夹不存在")
		return
	}
	openDesktopPath(w, dir, "folder")
}

// clearOfficeRecordsLocked preserves user files when an expert or all its
// chats are deleted. Materialized drafts can have settings without a log.
func (s *Controller) clearOfficeRecordsLocked(app string) error {
	paths, err := jsonl.OfficeRecordPaths(s.home, app, ".meta")
	if err != nil {
		return err
	}
	for _, meta := range paths {
		s.state.cancelSessionTitleLocked(meta)
		if err := os.RemoveAll(filepath.Dir(meta)); err != nil {
			return err
		}
	}
	return nil
}
