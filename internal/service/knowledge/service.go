// Package knowledge manages instance-wide document libraries and their vector indexes.
package knowledge

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/ezdemo/looprax/internal/infrastructure/localembedding"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
)

const (
	MaxDocumentBytes = 30 << 20
	MaxTextRunes     = 500_000
	MaxBases         = 32
	MaxDocuments     = 100
)

type Failure struct {
	status int
	msg    string
}

func (f *Failure) Error() string   { return f.msg }
func (f *Failure) HTTPStatus() int { return f.status }
func bad(msg string) error         { return &Failure{http.StatusBadRequest, msg} }

var (
	errNotFound = &Failure{http.StatusNotFound, "知识库或文档不存在"}
	errDisabled = &Failure{http.StatusConflict, "知识库未启用"}
	errBusy     = &Failure{http.StatusConflict, "文档正在建立索引，请稍后重试"}
)

type Service struct {
	store repository.KnowledgeStore
	cfg   func() *config.Loopra
	local *localembedding.Runtime

	mu       sync.RWMutex
	indexing map[string]bool // Per-document claim. Pending documents remain retryable after a restart.
	pulling  sync.Mutex      // Limit Loopra to one model download at a time.
}

type Overview struct {
	Settings model.KnowledgeSettings `json:"settings"`
	Usable   bool                    `json:"usable"`
	Bases    []model.KnowledgeBase   `json:"bases"`
}

func New(store repository.KnowledgeStore, cfg func() *config.Loopra) *Service {
	return &Service{store: store, cfg: cfg, local: localembedding.New(store.LocalModelsDir()), indexing: map[string]bool{}}
}

func (s *Service) load() (repository.KnowledgeCatalog, error) {
	catalog, err := s.store.Load(model.KnowledgeSettings{
		Backend: "local", Model: localembedding.DefaultModel(), ChunkSize: 1000, ChunkOverlap: 150, TopK: 6, ContextBudget: 6000,
	})
	if catalog.Settings.Backend == "ollama" {
		catalog.Settings.Backend = "local"
		catalog.Settings.Model = strings.TrimSuffix(catalog.Settings.Model, ":latest")
	}
	if catalog.Settings.Backend == "local" {
		if _, ok := localembedding.FindModel(catalog.Settings.Model); !ok {
			catalog.Settings.Model = localembedding.DefaultModel()
		}
	}
	return catalog, err
}

func validateSettings(settings *model.KnowledgeSettings) error {
	settings.Model = strings.TrimSpace(settings.Model)
	settings.ChannelID = strings.TrimSpace(settings.ChannelID)
	if settings.Backend != "remote" && settings.Backend != "local" {
		return bad("向量模型后端无效")
	}
	if settings.Backend == "local" {
		settings.ChannelID = ""
	}
	if settings.ChunkSize < 256 || settings.ChunkSize > 4096 || settings.ChunkOverlap < 0 || settings.ChunkOverlap > settings.ChunkSize/2 {
		return bad("分块大小需在 256–4096 字符之间，重叠不能超过分块大小的一半")
	}
	if settings.TopK < 1 || settings.TopK > 20 || settings.ContextBudget < 256 || settings.ContextBudget > 24000 {
		return bad("召回数量需在 1–20 之间，上下文预算需在 256–24000 字符之间")
	}
	if utf8.RuneCountInString(settings.Model) > 200 {
		return bad("向量模型名称过长")
	}
	return nil
}

func (s *Service) SetSettings(settings model.KnowledgeSettings) error {
	if err := validateSettings(&settings); err != nil {
		return err
	}
	if settings.Enabled {
		if _, err := s.resolveModel(settings); err != nil {
			return err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return err
	}
	catalog.Settings = settings
	return s.store.Save(catalog)
}

func (s *Service) TestModel(ctx context.Context, settings model.KnowledgeSettings) (int, error) {
	if err := validateSettings(&settings); err != nil {
		return 0, err
	}
	embedding, err := s.resolveModel(settings)
	if err != nil {
		return 0, err
	}
	vectors, err := embedding.embed(ctx, []string{"Loopra knowledge base"})
	if err != nil {
		return 0, &Failure{http.StatusBadGateway, err.Error()}
	}
	return len(vectors[0]), nil
}

func (s *Service) Overview() (Overview, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	catalog, err := s.load()
	if err != nil {
		return Overview{}, err
	}
	settings := catalog.Settings
	embedding, err := s.resolveModel(settings)
	revision := ""
	if err == nil {
		revision = embedding.revision(settings)
	}
	out := Overview{Settings: settings, Usable: settings.Enabled && revision != "", Bases: []model.KnowledgeBase{}}
	for _, record := range catalog.Bases {
		item := record.KnowledgeBase
		item.Documents, item.Ready = len(record.Docs), 0
		if out.Usable {
			for _, doc := range record.Docs {
				if doc.Index != "" && doc.Revision == revision {
					item.Ready++
				}
			}
		}
		out.Bases = append(out.Bases, item)
	}
	return out, nil
}

func (s *Service) SaveBase(id string, input model.KnowledgeBaseInput) (model.KnowledgeBase, error) {
	input.Name = strings.TrimSpace(input.Name)
	input.Description = strings.TrimSpace(input.Description)
	if input.Name == "" || utf8.RuneCountInString(input.Name) > 80 || utf8.RuneCountInString(input.Description) > 2000 {
		return model.KnowledgeBase{}, bad("知识库名称需为 1–80 字符，描述最多 2000 字符")
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return model.KnowledgeBase{}, err
	}
	if !catalog.Settings.Enabled {
		return model.KnowledgeBase{}, errDisabled
	}

	for _, existing := range catalog.Bases {
		if existing.ID != id && strings.EqualFold(existing.Name, input.Name) {
			return model.KnowledgeBase{}, bad("已存在同名知识库")
		}
	}
	if id == "" {
		if len(catalog.Bases) >= MaxBases {
			return model.KnowledgeBase{}, bad("已达到知识库数量上限")
		}
		id = uuid.NewString()
		catalog.Bases = append(catalog.Bases, repository.KnowledgeBaseRecord{KnowledgeBase: model.KnowledgeBase{ID: id}})
	}
	record := findBase(catalog, id)
	if record == nil {
		return model.KnowledgeBase{}, errNotFound
	}
	record.KnowledgeBaseInput = input
	if err := s.store.Save(catalog); err != nil {
		return model.KnowledgeBase{}, err
	}
	return record.KnowledgeBase, nil
}

func (s *Service) DeleteBase(baseID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return err
	}
	idx := slices.IndexFunc(catalog.Bases, func(b repository.KnowledgeBaseRecord) bool { return b.ID == baseID })
	if idx < 0 {
		return errNotFound
	}
	catalog.Bases = slices.Delete(catalog.Bases, idx, idx+1)
	if err := s.store.Save(catalog); err != nil {
		return err
	}
	return s.store.DeleteBase(baseID)
}

func (s *Service) DeleteDocument(baseID, docID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return err
	}
	base := findBase(catalog, baseID)
	if base == nil {
		return errNotFound
	}
	idx := slices.IndexFunc(base.Docs, func(d repository.KnowledgeDocumentRecord) bool { return d.ID == docID })
	if idx < 0 {
		return errNotFound
	}
	base.Docs = slices.Delete(base.Docs, idx, idx+1)
	if err := s.store.Save(catalog); err != nil {
		return err
	}
	return s.store.DeleteDocument(baseID, docID)
}

func (s *Service) Documents(baseID string) ([]model.KnowledgeDocument, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	catalog, err := s.load()
	if err != nil {
		return nil, err
	}
	if !catalog.Settings.Enabled {
		return nil, errDisabled
	}
	base := findBase(catalog, baseID)
	if base == nil {
		return nil, errNotFound
	}
	embedding, err := s.resolveModel(catalog.Settings)
	revision := ""
	if err == nil {
		revision = embedding.revision(catalog.Settings)
	}
	docs := make([]model.KnowledgeDocument, 0, len(base.Docs))
	for _, doc := range base.Docs {
		item := doc.KnowledgeDocument
		switch {
		case s.indexing[doc.ID]:
			item.Status, item.Error = "indexing", ""
		case doc.Index != "" && doc.Revision != revision:
			item.Status = "stale"
		}
		docs = append(docs, item)
	}
	return docs, nil
}

func (s *Service) ReadDocument(baseID, docID string, original bool) (model.KnowledgeDocument, []byte, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	catalog, err := s.load()
	if err != nil {
		return model.KnowledgeDocument{}, nil, err
	}
	if !catalog.Settings.Enabled {
		return model.KnowledgeDocument{}, nil, errDisabled
	}
	record := findDoc(catalog, baseID, docID)
	if record == nil {
		return model.KnowledgeDocument{}, nil, errNotFound
	}
	data, err := s.store.ReadDocument(baseID, docID, original)
	return record.KnowledgeDocument, data, err
}

func findBase(catalog repository.KnowledgeCatalog, baseID string) *repository.KnowledgeBaseRecord {
	for i := range catalog.Bases {
		if catalog.Bases[i].ID == baseID {
			return &catalog.Bases[i]
		}
	}
	return nil
}

func findDoc(catalog repository.KnowledgeCatalog, baseID, docID string) *repository.KnowledgeDocumentRecord {
	base := findBase(catalog, baseID)
	if base != nil {
		for i := range base.Docs {
			if base.Docs[i].ID == docID {
				return &base.Docs[i]
			}
		}
	}
	return nil
}

func (s *Service) currentModel(settings model.KnowledgeSettings) (embeddingModel, error) {
	if !settings.Enabled {
		return embeddingModel{}, errDisabled
	}
	return s.resolveModel(settings)
}

func (s *Service) AddDocument(baseID, name string, raw []byte, text string) (model.KnowledgeDocument, error) {
	name = strings.TrimSpace(name)
	text = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n"))
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00\r\n") || utf8.RuneCountInString(name) > 255 {
		return model.KnowledgeDocument{}, bad("文档名称无效")
	}
	if len(raw) == 0 || len(raw) > MaxDocumentBytes {
		return model.KnowledgeDocument{}, bad("文档大小需在 1 字节至 30 MB 之间")
	}
	if !utf8.ValidString(text) || text == "" || strings.ContainsRune(text, '\x00') || utf8.RuneCountInString(text) > MaxTextRunes {
		return model.KnowledgeDocument{}, bad("文档需要可提取文本且最多 500,000 字符")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return model.KnowledgeDocument{}, err
	}
	if _, err := s.currentModel(catalog.Settings); err != nil {
		return model.KnowledgeDocument{}, err
	}
	base := findBase(catalog, baseID)
	if base == nil {
		return model.KnowledgeDocument{}, errNotFound
	}
	if len(base.Docs) >= MaxDocuments {
		return model.KnowledgeDocument{}, bad("该知识库已达到文档数量上限")
	}
	doc := model.KnowledgeDocument{ID: uuid.NewString(), Name: name, Size: len(raw), Status: "pending"}
	if err := s.store.SaveDocument(baseID, doc.ID, raw, text); err != nil {
		_ = s.store.DeleteDocument(baseID, doc.ID)
		return model.KnowledgeDocument{}, err
	}
	base.Docs = append(base.Docs, repository.KnowledgeDocumentRecord{KnowledgeDocument: doc})
	if err := s.store.Save(catalog); err != nil {
		_ = s.store.DeleteDocument(baseID, doc.ID)
		return model.KnowledgeDocument{}, err
	}
	return doc, nil
}

func (s *Service) Reindex(ctx context.Context, baseID, docID string) (model.KnowledgeDocument, error) {
	text, settings, embedding, err := s.claimDocument(baseID, docID)
	if err != nil {
		return model.KnowledgeDocument{}, err
	}
	defer func() {
		s.mu.Lock()
		delete(s.indexing, docID)
		s.mu.Unlock()
	}()

	chunks, indexErr := buildIndex(ctx, embedding, settings, text)

	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return model.KnowledgeDocument{}, err
	}
	record := findDoc(catalog, baseID, docID)
	if record == nil {
		return model.KnowledgeDocument{}, errNotFound
	}
	revision := embedding.revision(settings)
	current, err := s.currentModel(catalog.Settings)
	if err != nil {
		return model.KnowledgeDocument{}, err
	}
	if current.revision(catalog.Settings) != revision {
		return model.KnowledgeDocument{}, &Failure{http.StatusConflict, "向量或分块设置已更改，请重新索引"}
	}
	if err := ctx.Err(); err != nil {
		return model.KnowledgeDocument{}, err
	}
	if indexErr != nil {
		if record.Index == "" || record.Revision != revision {
			record.Status = "failed"
		}
		record.Error = indexErr.Error()
		return record.KnowledgeDocument, s.store.Save(catalog)
	}

	oldIndex, nextIndex := record.Index, uuid.NewString()
	if err := s.store.SaveIndex(baseID, docID, nextIndex, chunks); err != nil {
		return model.KnowledgeDocument{}, err
	}
	record.Index, record.Revision = nextIndex, revision
	record.Status, record.Error, record.ChunkCount = "ready", "", len(chunks)
	if err := s.store.Save(catalog); err != nil {
		s.store.DeleteIndex(baseID, docID, nextIndex)
		return model.KnowledgeDocument{}, err
	}
	s.store.DeleteIndex(baseID, docID, oldIndex)
	return record.KnowledgeDocument, nil
}

func (s *Service) claimDocument(baseID, docID string) (string, model.KnowledgeSettings, embeddingModel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	catalog, err := s.load()
	if err != nil {
		return "", model.KnowledgeSettings{}, embeddingModel{}, err
	}
	settings := catalog.Settings
	embedding, err := s.currentModel(settings)
	if err != nil {
		return "", settings, embedding, err
	}
	if findDoc(catalog, baseID, docID) == nil {
		return "", settings, embedding, errNotFound
	}
	if s.indexing[docID] {
		return "", settings, embedding, errBusy
	}
	if len(s.indexing) >= 4 {
		return "", settings, embedding, &Failure{http.StatusTooManyRequests, "索引任务已满，请稍后重试"}
	}
	data, err := s.store.ReadDocument(baseID, docID, false)
	if err != nil {
		return "", settings, embedding, err
	}
	s.indexing[docID] = true
	return string(data), settings, embedding, nil
}

func buildIndex(ctx context.Context, embedding embeddingModel, settings model.KnowledgeSettings, text string) ([]repository.KnowledgeChunk, error) {
	byteLimit, batchSize := 0, 32
	if embedding.runtime != nil {
		byteLimit, batchSize = embedding.local.InputBytes(), 4
	}
	parts := chunkText(text, settings.ChunkSize, settings.ChunkOverlap, byteLimit)
	chunks := make([]repository.KnowledgeChunk, 0, len(parts))
	var dimension int
	for start := 0; start < len(parts); start += batchSize {
		batch := parts[start:min(start+batchSize, len(parts))]
		vectors, err := embedding.embed(ctx, batch)
		if err != nil {
			return nil, err
		}
		if dimension == 0 {
			dimension = len(vectors[0])
		}
		if len(vectors[0]) != dimension {
			return nil, fmt.Errorf("向量模型在索引期间返回了不同维度")
		}
		// Bound the size of a single document index even with very wide embeddings.
		if dimension*len(parts) > 4_000_000 {
			return nil, fmt.Errorf("文档索引过大，请增加分块大小或拆分文档")
		}
		for i, part := range batch {
			chunks = append(chunks, repository.KnowledgeChunk{Text: part, Vector: vectors[i]})
		}
	}
	return chunks, nil
}

func chunkText(text string, size, overlap, byteLimit int) []string {
	runes := []rune(text)
	var chunks []string
	for start := 0; start < len(runes); {
		end := min(start+size, len(runes))
		if byteLimit > 0 {
			bytes := 0
			for i := start; i < end; i++ {
				bytes += utf8.RuneLen(runes[i])
				if bytes > byteLimit {
					end = i
					break
				}
			}
		}
		if end < len(runes) {
			for i := end - 1; i >= start+(end-start)*3/4; i-- {
				if runes[i] == '\n' {
					end = i + 1
					break
				}
			}
		}
		if part := strings.TrimSpace(string(runes[start:end])); part != "" {
			chunks = append(chunks, part)
		}
		if end == len(runes) {
			break
		}
		nextOverlap := overlap
		if byteLimit > 0 {
			nextOverlap = min(overlap, (end-start)/2)
		}
		start = end - nextOverlap
	}
	return chunks
}
