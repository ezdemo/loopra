package knowledge

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/repository"
)

// TurnBases treats a nil selection as the instance defaults and an explicit
// empty array as an opt-out. Returned IDs are the only libraries a turn can search.
func (s *Service) TurnBases(selection []string) ([]model.KnowledgeBase, error) {
	if selection != nil && len(selection) == 0 {
		return nil, nil
	}
	view, err := s.Overview()
	if err != nil {
		return nil, err
	}
	if !view.Usable {
		if len(selection) == 0 {
			return nil, nil
		}
		if !view.Settings.Enabled {
			return nil, errDisabled
		}
		return nil, bad("请配置向量模型")
	}
	var bases []model.KnowledgeBase
	for _, base := range view.Bases {
		if (selection == nil && base.DefaultOpen && base.Ready > 0) || slices.Contains(selection, base.ID) {
			bases = append(bases, base)
		}
	}
	if selection != nil {
		for _, id := range selection {
			if !slices.ContainsFunc(bases, func(base model.KnowledgeBase) bool { return base.ID == id }) {
				return nil, errNotFound
			}
		}
	}
	return bases, nil
}

func (s *Service) Search(ctx context.Context, baseIDs []string, query string) ([]model.KnowledgeHit, error) {
	query = strings.TrimSpace(query)
	if query == "" || utf8.RuneCountInString(query) > 4000 || len(baseIDs) == 0 || len(baseIDs) > MaxBases {
		return nil, bad("请指定知识库并输入 1–4000 字符的检索词")
	}

	s.mu.RLock()
	catalog, err := s.load()
	s.mu.RUnlock()
	if err != nil {
		return nil, err
	}
	embedding, err := s.currentModel(catalog.Settings)
	if err != nil {
		return nil, err
	}
	revision := embedding.revision(catalog.Settings)
	ready := false
	for _, id := range baseIDs {
		base := findBase(catalog, id)
		if base == nil {
			return nil, errNotFound
		}
		ready = ready || slices.ContainsFunc(base.Docs, func(record repository.KnowledgeDocumentRecord) bool {
			return record.Index != "" && record.Revision == revision
		})
	}
	if !ready {
		return []model.KnowledgeHit{}, nil
	}
	vectors, err := embedding.embedQuery(ctx, query)
	if err != nil {
		return nil, err
	}
	return s.rank(ctx, baseIDs, vectors[0], revision)
}

func (s *Service) rank(ctx context.Context, baseIDs []string, query []float32, revision string) ([]model.KnowledgeHit, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	catalog, err := s.load()
	if err != nil {
		return nil, err
	}
	settings := catalog.Settings
	current, err := s.currentModel(settings)
	if err != nil {
		return nil, err
	}
	if current.revision(settings) != revision {
		return nil, bad("向量或分块设置已更改，请重试")
	}
	hits := make([]model.KnowledgeHit, 0, settings.TopK)
	for _, base := range catalog.Bases {
		if !slices.Contains(baseIDs, base.ID) {
			continue
		}
		for _, doc := range base.Docs {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if doc.Index == "" || doc.Revision != revision {
				continue
			}
			chunks, err := s.store.LoadIndex(base.ID, doc.ID, doc.Index)
			if err != nil {
				return nil, err
			}
			for i, chunk := range chunks {
				if len(chunk.Vector) != len(query) {
					return nil, fmt.Errorf("向量维度已更改，请重新索引文档")
				}
				score := dot(query, chunk.Vector)
				if score <= 0 || (len(hits) == settings.TopK && score <= hits[len(hits)-1].Score) {
					continue
				}
				pos := len(hits)
				for pos > 0 && score > hits[pos-1].Score {
					pos--
				}
				hit := model.KnowledgeHit{BaseID: base.ID, Base: base.Name, DocumentID: doc.ID, Document: doc.Name, Chunk: i + 1, Text: chunk.Text, Score: score}
				hits = slices.Insert(hits, pos, hit)
				if len(hits) > settings.TopK {
					hits = hits[:settings.TopK]
				}
			}
		}
	}
	budget := settings.ContextBudget
	for i := range hits {
		if budget == 0 {
			return hits[:i], nil
		}
		runes := []rune(hits[i].Text)
		hits[i].Text = string(runes[:min(len(runes), budget)])
		budget -= min(len(runes), budget)
	}
	return hits, nil
}

func dot(a, b []float32) float64 {
	var score float64
	for i := range a {
		score += float64(a[i]) * float64(b[i])
	}
	return score
}
