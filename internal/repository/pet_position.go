package repository

import (
	"encoding/json"
	"errors"
	"os"
	"sync"
)

var petPositionMu sync.Mutex

// UpdatePetPosition serializes native window saves with workbench updates.
// Neither should replace unrelated settings or overwrite an unreadable file.
func UpdatePetPosition(path string, update func(map[string]any)) error {
	petPositionMu.Lock()
	defer petPositionMu.Unlock()
	doc := make(map[string]any)
	data, err := os.ReadFile(path)
	if err == nil {
		if err := json.Unmarshal(data, &doc); err != nil {
			return err
		}
		if doc == nil {
			return errors.New("invalid pet position object")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	update(doc)
	return WriteJSON(path, doc)
}
