package repository

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/ezdemo/looprax/internal/model"
)

// DiaryRepository 持久化办公日记数据到 <home>/office-diary/state.json。
type DiaryRepository struct {
	home string
	mu   sync.Mutex
}

func NewDiaryRepository(home string) *DiaryRepository {
	return &DiaryRepository{home: home}
}

func (r *DiaryRepository) path() string {
	return filepath.Join(r.home, "office-diary", "state.json")
}

func defaultDiaryState() model.DiaryState {
	return model.DiaryState{
		Version:       1,
		Settings:      model.DefaultDiarySettings(),
		Conversations: []model.DiaryConversation{},
		Candidates:    []model.DiaryCandidate{},
		Topics:        []model.DiaryTopicNode{},
		Profile:       []model.DiaryProfileItem{},
		Moods:         []model.DiaryMoodEntry{},
		Logs:          []model.DiaryLogEntry{},
		CareItems:     []model.DiaryCareItem{},
		DailyTurns:    map[string]int{},
	}
}

func normalizeDiaryState(state *model.DiaryState) {
	if state.Version == 0 {
		state.Version = 1
	}
	if state.Settings.IdleSeconds <= 0 {
		state.Settings.IdleSeconds = 180
	}
	if state.Settings.CareIntervalHours <= 0 {
		state.Settings.CareIntervalHours = 24
	}
	if state.Conversations == nil {
		state.Conversations = []model.DiaryConversation{}
	}
	if state.Candidates == nil {
		state.Candidates = []model.DiaryCandidate{}
	}
	if state.Topics == nil {
		state.Topics = []model.DiaryTopicNode{}
	}
	if state.Profile == nil {
		state.Profile = []model.DiaryProfileItem{}
	}
	if state.Moods == nil {
		state.Moods = []model.DiaryMoodEntry{}
	}
	if state.Logs == nil {
		state.Logs = []model.DiaryLogEntry{}
	}
	if state.CareItems == nil {
		state.CareItems = []model.DiaryCareItem{}
	}
	if state.DailyTurns == nil {
		state.DailyTurns = map[string]int{}
	}
}

func (r *DiaryRepository) loadLocked() (model.DiaryState, error) {
	data, err := os.ReadFile(r.path())
	if errors.Is(err, os.ErrNotExist) {
		return defaultDiaryState(), nil
	}
	if err != nil {
		return model.DiaryState{}, fmt.Errorf("read office diary: %w", err)
	}
	var state model.DiaryState
	if err := json.Unmarshal(data, &state); err != nil {
		return model.DiaryState{}, fmt.Errorf("decode office diary: %w", err)
	}
	normalizeDiaryState(&state)
	return state, nil
}

func (r *DiaryRepository) Load() (model.DiaryState, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.loadLocked()
}

func (r *DiaryRepository) Update(change func(*model.DiaryState) error) (model.DiaryState, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	state, err := r.loadLocked()
	if err != nil {
		return model.DiaryState{}, err
	}
	if err := change(&state); err != nil {
		return model.DiaryState{}, err
	}
	normalizeDiaryState(&state)
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return model.DiaryState{}, fmt.Errorf("encode office diary: %w", err)
	}
	if err := WriteFile(r.path(), append(data, '\n')); err != nil {
		return model.DiaryState{}, fmt.Errorf("write office diary: %w", err)
	}
	return state, nil
}
