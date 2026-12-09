package repository

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/ezdemo/looprax/internal/model"
)

type KnowledgeDocumentRecord struct {
	model.KnowledgeDocument
	Index    string `json:"index,omitempty"`
	Revision string `json:"revision,omitempty"`
}

type KnowledgeBaseRecord struct {
	model.KnowledgeBase
	Docs []KnowledgeDocumentRecord `json:"docs"`
}

type KnowledgeCatalog struct {
	Settings model.KnowledgeSettings `json:"settings"`
	Bases    []KnowledgeBaseRecord   `json:"bases"`
}

type KnowledgeChunk struct {
	Text   string
	Vector []float32
}

type KnowledgeStore struct{ root string }

func NewKnowledgeStore(home string) KnowledgeStore {
	return KnowledgeStore{root: filepath.Join(home, "knowledge")}
}

func (s KnowledgeStore) LocalModelsDir() string { return filepath.Join(s.root, "models") }

func (s KnowledgeStore) Load(defaults model.KnowledgeSettings) (KnowledgeCatalog, error) {
	catalog := KnowledgeCatalog{Settings: defaults}
	err := readKnowledgeJSON(filepath.Join(s.root, "catalog.json"), &catalog)
	if errors.Is(err, os.ErrNotExist) {
		return catalog, nil
	}
	return catalog, err
}

func (s KnowledgeStore) Save(catalog KnowledgeCatalog) error {
	return WriteJSON(filepath.Join(s.root, "catalog.json"), catalog)
}

func (s KnowledgeStore) docDir(base, doc string) string { return filepath.Join(s.root, base, doc) }

func (s KnowledgeStore) SaveDocument(base, doc string, data []byte, text string) error {
	dir := s.docDir(base, doc)
	if err := WriteFile(filepath.Join(dir, "original"), data); err != nil {
		return err
	}
	return WriteFile(filepath.Join(dir, "text"), []byte(text))
}

func (s KnowledgeStore) ReadDocument(base, doc string, original bool) ([]byte, error) {
	name := "text"
	if original {
		name = "original"
	}
	return os.ReadFile(filepath.Join(s.docDir(base, doc), name))
}

func (s KnowledgeStore) DeleteDocument(base, doc string) error {
	return os.RemoveAll(s.docDir(base, doc))
}

func (s KnowledgeStore) DeleteBase(base string) error {
	return os.RemoveAll(filepath.Join(s.root, base))
}

func (s KnowledgeStore) SaveIndex(base, doc, id string, chunks []KnowledgeChunk) error {
	data, err := json.Marshal(chunks)
	if err != nil {
		return err
	}
	return WriteFile(filepath.Join(s.docDir(base, doc), id+".json"), data)
}

func (s KnowledgeStore) LoadIndex(base, doc, id string) ([]KnowledgeChunk, error) {
	var chunks []KnowledgeChunk
	err := readKnowledgeJSON(filepath.Join(s.docDir(base, doc), id+".json"), &chunks)
	return chunks, err
}

func (s KnowledgeStore) DeleteIndex(base, doc, id string) {
	if id != "" {
		_ = os.Remove(filepath.Join(s.docDir(base, doc), id+".json"))
	}
}

func readKnowledgeJSON(path string, target any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, target)
}
