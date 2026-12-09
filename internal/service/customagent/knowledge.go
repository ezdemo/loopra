package customagent

import (
	"bufio"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/ezdemo/looprax/internal/infrastructure/fsutil"
	"github.com/ezdemo/looprax/internal/repository"
)

const (
	knowledgeMaxBytes   = 2 << 20
	knowledgeMaxFiles   = 200
	knowledgeExcerptMax = 160
)

// KnowledgeFile describes one Markdown file inside an expert's knowledge/ directory.
type KnowledgeFile struct {
	Path      string `json:"path"`
	Title     string `json:"title"`
	Excerpt   string `json:"excerpt"`
	Size      int64  `json:"size"`
	UpdatedAt int64  `json:"updatedAt"`
}

// KnowledgeSearchHit is a matching snippet from an expert's knowledge/ directory.
type KnowledgeSearchHit struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Snippet string `json:"snippet"`
}

func isMarkdownPath(rel string) bool {
	ext := strings.ToLower(filepath.Ext(rel))
	return ext == ".md" || ext == ".markdown"
}

func normalizeKnowledgePath(rel string) (string, error) {
	raw := strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if raw == "" {
		return "", errors.New("知识库文件名不能为空")
	}
	clean := filepath.ToSlash(filepath.Clean(raw))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "/") || strings.HasPrefix(clean, "../") || strings.Contains(clean, "\x00") {
		return "", errors.New("知识库文件路径无效")
	}
	for _, part := range strings.Split(clean, "/") {
		if part == "" || part == "." || part == ".." || strings.HasPrefix(part, ".") {
			return "", errors.New("知识库文件路径无效")
		}
	}
	if !isMarkdownPath(clean) {
		return "", errors.New("知识库文件仅支持 .md 或 .markdown 格式")
	}
	return clean, nil
}

func summarizeMarkdown(relPath, content string) (title, excerpt string) {
	base := strings.TrimSuffix(filepath.Base(relPath), filepath.Ext(relPath))
	title = base
	var bodyParts []string
	scanner := bufio.NewScanner(strings.NewReader(content))
	inFrontmatter := false
	lineNo := 0
	for scanner.Scan() {
		lineNo++
		line := strings.TrimSpace(scanner.Text())
		if lineNo == 1 && line == "---" {
			inFrontmatter = true
			continue
		}
		if inFrontmatter {
			if line == "---" {
				inFrontmatter = false
			}
			continue
		}
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			heading := strings.TrimSpace(strings.TrimLeft(line, "#"))
			if heading != "" && title == base {
				title = heading
				continue
			}
		}
		bodyParts = append(bodyParts, line)
		if utf8.RuneCountInString(strings.Join(bodyParts, " ")) >= knowledgeExcerptMax {
			break
		}
	}
	excerpt = strings.Join(bodyParts, " ")
	runes := []rune(excerpt)
	if len(runes) > knowledgeExcerptMax {
		excerpt = string(runes[:knowledgeExcerptMax]) + "…"
	}
	return title, excerpt
}

func listKnowledgeDir(root string) ([]KnowledgeFile, error) {
	info, err := os.Stat(root)
	if errors.Is(err, os.ErrNotExist) || (err == nil && !info.IsDir()) {
		return []KnowledgeFile{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	files := []KnowledgeFile{}
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.IsDir() {
			if path != root && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if len(files) >= knowledgeMaxFiles || !isMarkdownPath(d.Name()) || d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		fi, err := d.Info()
		if err != nil || !fi.Mode().IsRegular() {
			return nil
		}
		title := strings.TrimSuffix(filepath.Base(rel), filepath.Ext(rel))
		excerpt := ""
		if fi.Size() <= knowledgeMaxBytes {
			if data, err := os.ReadFile(path); err == nil {
				title, excerpt = summarizeMarkdown(rel, string(data))
			}
		}
		files = append(files, KnowledgeFile{
			Path:      rel,
			Title:     title,
			Excerpt:   excerpt,
			Size:      fi.Size(),
			UpdatedAt: fi.ModTime().UnixMilli(),
		})
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return files, nil
}

// ListKnowledge lists Markdown files inside the expert's knowledge/ directory.
func (s *Store) ListKnowledge(id string) ([]KnowledgeFile, error) {
	if !IsID(id) {
		return nil, ErrNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.ensureAgentExistsLocked(id); err != nil {
		return nil, err
	}
	return listKnowledgeDir(s.KnowledgeDir(id))
}

// ReadKnowledge reads one Markdown file from the expert's knowledge/ directory.
func (s *Store) ReadKnowledge(id, relPath string) (string, error) {
	if !IsID(id) {
		return "", ErrNotFound
	}
	clean, err := normalizeKnowledgePath(relPath)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.ensureAgentExistsLocked(id); err != nil {
		return "", err
	}
	target, err := fsutil.SafeJoin(s.KnowledgeDir(id), filepath.FromSlash(clean))
	if err != nil {
		return "", errors.New("知识库文件路径无效")
	}
	info, err := os.Stat(target)
	if errors.Is(err, os.ErrNotExist) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrStorage, err)
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("目标不是普通文件")
	}
	if info.Size() > knowledgeMaxBytes {
		return "", fmt.Errorf("知识库文件超过 %d MiB", knowledgeMaxBytes>>20)
	}
	data, err := os.ReadFile(target)
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrStorage, err)
	}
	return string(data), nil
}

// WriteKnowledge creates or updates one Markdown file inside the expert's knowledge/ directory.
func (s *Store) WriteKnowledge(id, relPath, content string) (*KnowledgeFile, error) {
	if !IsID(id) {
		return nil, ErrNotFound
	}
	clean, err := normalizeKnowledgePath(relPath)
	if err != nil {
		return nil, err
	}
	if len(content) > knowledgeMaxBytes {
		return nil, fmt.Errorf("知识库文件超过 %d MiB", knowledgeMaxBytes>>20)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.ensureAgentExistsLocked(id); err != nil {
		return nil, err
	}
	root := s.KnowledgeDir(id)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	target, err := fsutil.SafeJoin(root, filepath.FromSlash(clean))
	if err != nil {
		return nil, errors.New("知识库文件路径无效")
	}
	if err := repository.WriteFile(target, []byte(content)); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	info, err := os.Stat(target)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrStorage, err)
	}
	title, excerpt := summarizeMarkdown(clean, content)
	return &KnowledgeFile{
		Path:      clean,
		Title:     title,
		Excerpt:   excerpt,
		Size:      info.Size(),
		UpdatedAt: info.ModTime().UnixMilli(),
	}, nil
}

// DeleteKnowledge deletes one Markdown file inside the expert's knowledge/ directory.
func (s *Store) DeleteKnowledge(id, relPath string) error {
	if !IsID(id) {
		return ErrNotFound
	}
	clean, err := normalizeKnowledgePath(relPath)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.ensureAgentExistsLocked(id); err != nil {
		return err
	}
	root := s.KnowledgeDir(id)
	target, err := fsutil.SafeJoin(root, filepath.FromSlash(clean))
	if err != nil {
		return errors.New("知识库文件路径无效")
	}
	if err := os.Remove(target); errors.Is(err, os.ErrNotExist) {
		return ErrNotFound
	} else if err != nil {
		return fmt.Errorf("%w: %w", ErrStorage, err)
	}
	// Prune empty intermediate subdirectories under knowledge/.
	for parent := filepath.Dir(target); parent != root && fsutil.WithinPath(root, parent); parent = filepath.Dir(parent) {
		entries, err := os.ReadDir(parent)
		if err != nil || len(entries) > 0 {
			break
		}
		_ = os.Remove(parent)
	}
	return nil
}

// SearchKnowledge performs case-insensitive keyword search across the expert's knowledge/*.md files.
func (s *Store) SearchKnowledge(id, query string, limit int) ([]KnowledgeSearchHit, error) {
	if limit <= 0 {
		limit = 8
	}
	terms := strings.Fields(strings.ToLower(strings.TrimSpace(query)))
	if len(terms) == 0 {
		return []KnowledgeSearchHit{}, nil
	}
	files, err := s.ListKnowledge(id)
	if err != nil {
		return nil, err
	}
	type scored struct {
		hit   KnowledgeSearchHit
		score int
	}
	var results []scored
	for _, f := range files {
		text, err := s.ReadKnowledge(id, f.Path)
		if err != nil {
			continue
		}
		lower := strings.ToLower(text)
		lowerMeta := strings.ToLower(f.Path + " " + f.Title)
		score := 0
		firstPos := -1
		for _, term := range terms {
			if strings.Contains(lowerMeta, term) {
				score += 3
			}
			if idx := strings.Index(lower, term); idx >= 0 {
				score += strings.Count(lower, term)
				if firstPos < 0 || idx < firstPos {
					firstPos = idx
				}
			}
		}
		if score == 0 {
			continue
		}
		snippet := extractSnippet(text, firstPos, 320)
		results = append(results, scored{
			hit:   KnowledgeSearchHit{Path: f.Path, Title: f.Title, Snippet: snippet},
			score: score,
		})
	}
	sort.Slice(results, func(i, j int) bool {
		if results[i].score != results[j].score {
			return results[i].score > results[j].score
		}
		return results[i].hit.Path < results[j].hit.Path
	})
	if len(results) > limit {
		results = results[:limit]
	}
	out := make([]KnowledgeSearchHit, 0, len(results))
	for _, r := range results {
		out = append(out, r.hit)
	}
	return out, nil
}

func extractSnippet(text string, bytePos, maxRunes int) string {
	if bytePos < 0 {
		runes := []rune(strings.TrimSpace(text))
		if len(runes) > maxRunes {
			return string(runes[:maxRunes]) + "…"
		}
		return string(runes)
	}
	runePos := utf8.RuneCountInString(text[:min(bytePos, len(text))])
	runes := []rune(text)
	start := max(0, runePos-maxRunes/3)
	end := min(len(runes), start+maxRunes)
	snippet := strings.TrimSpace(string(runes[start:end]))
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(runes) {
		snippet += "…"
	}
	return snippet
}
