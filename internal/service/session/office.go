package session

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/ezdemo/looprax/adk/session/jsonl"
)

// MaterializeOffice publishes the folder and the prepared settings together.
// The caller serializes it with updates to this session's settings.
func (s *Store) MaterializeOffice(name string) (string, error) {
	dir := jsonl.OfficeDir(s.home, s.app, name)
	if dir == "" {
		return "", fmt.Errorf("无效的办公会话")
	}
	if info, err := os.Lstat(dir); err == nil {
		if !info.IsDir() {
			return "", fmt.Errorf("办公会话目录不可用")
		}
		state, err := os.Lstat(filepath.Join(dir, jsonl.OfficeStateDir))
		if err != nil || !state.IsDir() {
			return "", fmt.Errorf("办公会话记录目录不可用")
		}
		meta, err := os.Lstat(jsonl.RecordPath(s.home, s.app, name, ".meta"))
		if err != nil || !meta.Mode().IsRegular() {
			return "", fmt.Errorf("办公会话已删除或设置不可用")
		}
		return dir, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	pendingMeta := s.draftMetaPath(name)
	data, err := os.ReadFile(pendingMeta)
	if err != nil {
		return "", fmt.Errorf("读取办公会话设置: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		return "", err
	}
	tmp, err := os.MkdirTemp(filepath.Dir(dir), ".office-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	stateDir := filepath.Join(tmp, jsonl.OfficeStateDir)
	if err := os.Mkdir(stateDir, 0o700); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(stateDir, name+".meta"), data, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, dir); err != nil {
		return "", err
	}
	// The active copy is now authoritative. If cleanup fails, a later retry
	// can ignore this draft, but the conversation is already safe to use.
	_ = os.Remove(pendingMeta)
	return dir, nil
}
