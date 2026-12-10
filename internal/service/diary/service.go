// Package diary 管理办公模式的「办公日记」：对话记忆捕获、空闲提炼沉淀、
// 用户画像、记忆树、情绪日记、整理记录与主动关心。
package diary

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	adkmodel "google.golang.org/adk/v2/model"
	"google.golang.org/genai"

	"github.com/ezdemo/looprax/adk/model/provider"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/memory"
)

var (
	ErrInvalid  = errors.New("办公日记参数不正确")
	ErrNotFound = errors.New("记录不存在")
)

const (
	maxConversations = 300
	maxCandidates    = 500
	maxLogs          = 300
	maxMoods         = 365
	maxCareItems     = 200
)

type Service struct {
	repo       *repository.DiaryRepository
	memories   *memory.Service
	cfgSnap    func() *config.Loopra
	now        func() time.Time
	llmExtract func(ctx context.Context, cfg *config.Loopra, modelOverride string, prompt string) (string, error)

	mu        sync.Mutex
	closed    bool
	bgCtx     context.Context
	bgCancel  context.CancelFunc
	idleTimer *time.Timer
	wg        sync.WaitGroup
}

func NewService(repo *repository.DiaryRepository, memories *memory.Service, cfgSnap func() *config.Loopra) *Service {
	bgCtx, bgCancel := context.WithCancel(context.Background())
	s := &Service{
		repo:     repo,
		memories: memories,
		cfgSnap:  cfgSnap,
		now:      time.Now,
		bgCtx:    bgCtx,
		bgCancel: bgCancel,
	}
	s.llmExtract = callLLM
	return s
}

func (s *Service) Close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}
	s.bgCancel()
	s.mu.Unlock()
	s.wg.Wait()
}

func newID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func (s *Service) nowUTC() string {
	return s.now().UTC().Format("2006-01-02T15:04:05.000000000Z")
}

func (s *Service) todayLocal() string {
	return s.now().Format("2006-01-02")
}

func truncateRunes(text string, limit int) string {
	text = strings.TrimSpace(text)
	if limit <= 0 || utf8.RuneCountInString(text) <= limit {
		return text
	}
	return string([]rune(text)[:limit]) + "…"
}

func (s *Service) globalMemories() ([]model.Memory, error) {
	if s.memories == nil {
		return []model.Memory{}, nil
	}
	entries, err := s.memories.List("", "")
	if err != nil {
		return nil, err
	}
	if entries == nil {
		return []model.Memory{}, nil
	}
	return entries, nil
}

func (s *Service) Snapshot() (model.DiarySnapshot, error) {
	state, err := s.repo.Load()
	if err != nil {
		return model.DiarySnapshot{}, err
	}
	memories, err := s.globalMemories()
	if err != nil {
		return model.DiarySnapshot{}, err
	}
	overview := s.buildOverview(state, memories)
	return model.DiarySnapshot{
		Overview: overview,
		State:    state,
		Memories: memories,
	}, nil
}

func (s *Service) Overview() (model.DiaryOverview, error) {
	snap, err := s.Snapshot()
	if err != nil {
		return model.DiaryOverview{}, err
	}
	return snap.Overview, nil
}

func (s *Service) buildOverview(state model.DiaryState, memories []model.Memory) model.DiaryOverview {
	pending := 0
	consolidated := 0
	for _, c := range state.Candidates {
		switch c.Status {
		case "pending":
			pending++
		case "approved":
			consolidated++
		}
	}
	unreadCare := make([]model.DiaryCareItem, 0)
	for _, item := range state.CareItems {
		if item.Status == "unread" {
			unreadCare = append(unreadCare, item)
		}
	}
	sort.SliceStable(unreadCare, func(i, j int) bool { return unreadCare[i].CreatedAt > unreadCare[j].CreatedAt })

	now := s.now()
	days := make([]string, 7)
	labels := make([]string, 7)
	for i := 6; i >= 0; i-- {
		d := now.AddDate(0, 0, -i)
		idx := 6 - i
		days[idx] = d.Format("2006-01-02")
		labels[idx] = d.Format("01-02")
	}

	turnsPoints := make([]model.DiaryDayPoint, 7)
	for i, date := range days {
		turnsPoints[i] = model.DiaryDayPoint{
			Date:  date,
			Label: labels[i],
			Count: state.DailyTurns[date],
		}
	}

	memByDate := map[string]int{}
	for _, m := range memories {
		if ts, err := time.Parse(time.RFC3339Nano, m.CreatedAt); err == nil {
			key := ts.In(now.Location()).Format("2006-01-02")
			memByDate[key]++
		} else if len(m.CreatedAt) >= 10 {
			memByDate[m.CreatedAt[:10]]++
		}
	}
	for _, c := range state.Candidates {
		if c.Status != "pending" {
			continue
		}
		if ts, err := time.Parse(time.RFC3339Nano, c.CreatedAt); err == nil {
			key := ts.In(now.Location()).Format("2006-01-02")
			memByDate[key]++
		}
	}
	growthPoints := make([]model.DiaryDayPoint, 7)
	for i, date := range days {
		growthPoints[i] = model.DiaryDayPoint{
			Date:  date,
			Label: labels[i],
			Count: memByDate[date],
		}
	}

	typeMap := map[string]int{}
	for _, m := range memories {
		k := m.Kind
		if k == "" {
			k = "fact"
		}
		typeMap[k]++
	}
	for _, c := range state.Candidates {
		if c.Status == "pending" {
			k := c.Kind
			if k == "" {
				k = "fact"
			}
			typeMap[k]++
		}
	}
	typeOrder := []string{"fact", "preference", "environment", "work", "goal", "habit", "relationship"}
	types := make([]model.DiaryTypeCount, 0, len(typeMap))
	seen := map[string]bool{}
	for _, k := range typeOrder {
		if count := typeMap[k]; count > 0 {
			types = append(types, model.DiaryTypeCount{Kind: k, Count: count})
			seen[k] = true
		}
	}
	for k, count := range typeMap {
		if !seen[k] && count > 0 {
			types = append(types, model.DiaryTypeCount{Kind: k, Count: count})
		}
	}

	recentCare := unreadCare
	if len(recentCare) > 3 {
		recentCare = recentCare[:3]
	}

	return model.DiaryOverview{
		Stats: model.DiaryStats{
			LongTermCount:     len(memories),
			TopicCount:        len(state.Topics),
			ConversationCount: len(state.Conversations),
			PendingCount:      pending,
			ConsolidatedCount: consolidated,
			UnreadCareCount:   len(unreadCare),
		},
		Running:            state.Settings.Enabled && state.Settings.AutoCapture,
		Enabled:            state.Settings.Enabled,
		LastConsolidatedAt: state.LastConsolidatedAt,
		DailyTurns:         turnsPoints,
		DailyMemoryGrowth:  growthPoints,
		MemoryTypes:        types,
		RecentCare:         recentCare,
	}
}

func appendLog(state *model.DiaryState, entry model.DiaryLogEntry) {
	state.Logs = append([]model.DiaryLogEntry{entry}, state.Logs...)
	if len(state.Logs) > maxLogs {
		state.Logs = state.Logs[:maxLogs]
	}
}

// CaptureTurn 在办公模式对话轮次结束后记录对话记忆，并按配置调度空闲自动提炼。
func (s *Service) CaptureTurn(sessionName, workspaceHash, expertName, title, userText, assistantText string) {
	userText = strings.TrimSpace(userText)
	assistantText = strings.TrimSpace(assistantText)
	if sessionName == "" || (userText == "" && assistantText == "") {
		return
	}
	var shouldSchedule bool
	var idleSeconds int
	now := s.nowUTC()
	today := s.todayLocal()
	_, err := s.repo.Update(func(state *model.DiaryState) error {
		if !state.Settings.Enabled || !state.Settings.AutoCapture {
			return nil
		}
		state.DailyTurns[today]++
		userSnippet := truncateRunes(userText, 240)
		assistantSnippet := truncateRunes(assistantText, 320)
		summary := truncateRunes(userText, 120)
		if title == "" {
			title = truncateRunes(userText, 30)
		}
		updated := false
		for i := range state.Conversations {
			if state.Conversations[i].SessionName == sessionName {
				c := &state.Conversations[i]
				c.WorkspaceHash = workspaceHash
				if expertName != "" {
					c.ExpertName = expertName
				}
				if title != "" {
					c.Title = title
				}
				c.UserSnippet = userSnippet
				c.AssistantSnippet = assistantSnippet
				c.Summary = summary
				c.Turns++
				c.Status = "captured"
				c.Date = today
				c.UpdatedAt = now
				updated = true
				break
			}
		}
		if !updated {
			conv := model.DiaryConversation{
				ID:               newID(),
				SessionName:      sessionName,
				WorkspaceHash:    workspaceHash,
				ExpertName:       expertName,
				Title:            title,
				Summary:          summary,
				UserSnippet:      userSnippet,
				AssistantSnippet: assistantSnippet,
				Turns:            1,
				Status:           "captured",
				Date:             today,
				CreatedAt:        now,
				UpdatedAt:        now,
			}
			state.Conversations = append([]model.DiaryConversation{conv}, state.Conversations...)
			if len(state.Conversations) > maxConversations {
				state.Conversations = state.Conversations[:maxConversations]
			}
		}
		sort.SliceStable(state.Conversations, func(i, j int) bool {
			return state.Conversations[i].UpdatedAt > state.Conversations[j].UpdatedAt
		})
		appendLog(state, model.DiaryLogEntry{
			ID:           newID(),
			Action:       "capture",
			Trigger:      "auto",
			Summary:      fmt.Sprintf("已捕获对话「%s」", truncateRunes(title, 36)),
			CreatedCount: boolToInt(!updated),
			UpdatedCount: boolToInt(updated),
			Status:       "success",
			CreatedAt:    now,
		})
		shouldSchedule = state.Settings.AutoConsolidate
		idleSeconds = state.Settings.IdleSeconds
		return nil
	})
	if err != nil {
		logging.Errorf("diary", "capture turn failed: %v", err)
		return
	}
	if shouldSchedule {
		s.scheduleIdleConsolidate(time.Duration(idleSeconds) * time.Second)
	}
}

func (s *Service) scheduleIdleConsolidate(delay time.Duration) {
	if delay < 5*time.Second {
		delay = 5 * time.Second
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	if s.idleTimer != nil {
		s.idleTimer.Stop()
	}
	s.idleTimer = time.AfterFunc(delay, func() {
		s.mu.Lock()
		if s.closed {
			s.mu.Unlock()
			return
		}
		s.wg.Add(1)
		s.mu.Unlock()
		defer s.wg.Done()
		ctx, cancel := context.WithTimeout(s.bgCtx, 45*time.Second)
		defer cancel()
		if _, err := s.Consolidate(ctx, "auto"); err != nil && !errors.Is(err, context.Canceled) {
			logging.Warnf("diary", "idle consolidate failed: %v", err)
		}
	})
}

type extractionResult struct {
	Candidates []struct {
		Title      string  `json:"title"`
		Content    string  `json:"content"`
		Kind       string  `json:"kind"`
		Topic      string  `json:"topic"`
		Confidence float64 `json:"confidence"`
	} `json:"candidates"`
	Profile []struct {
		Category   string  `json:"category"`
		Label      string  `json:"label"`
		Value      string  `json:"value"`
		Confidence float64 `json:"confidence"`
	} `json:"profile"`
	Mood *struct {
		Mood       string   `json:"mood"`
		Score      int      `json:"score"`
		Summary    string   `json:"summary"`
		Triggers   []string `json:"triggers"`
		Highlights []string `json:"highlights"`
	} `json:"mood"`
	Care *struct {
		Title           string `json:"title"`
		Message         string `json:"message"`
		Category        string `json:"category"`
		Reason          string `json:"reason"`
		SuggestedPrompt string `json:"suggestedPrompt"`
	} `json:"care"`
}

// Consolidate 对尚未整理的办公对话记忆进行提炼，生成候选记忆、用户画像、情绪日记和主动关心。
func (s *Service) Consolidate(ctx context.Context, trigger string) (model.DiaryLogEntry, error) {
	if trigger != "auto" && trigger != "manual" {
		trigger = "manual"
	}
	state, err := s.repo.Load()
	if err != nil {
		return model.DiaryLogEntry{}, err
	}
	var targets []model.DiaryConversation
	for _, c := range state.Conversations {
		if c.Status == "captured" {
			targets = append(targets, c)
		}
	}
	now := s.nowUTC()
	if len(targets) == 0 {
		logEntry := model.DiaryLogEntry{
			ID:        newID(),
			Action:    "consolidate",
			Trigger:   trigger,
			Summary:   "暂无待提炼的新对话记忆",
			Status:    "skipped",
			CreatedAt: now,
		}
		_, _ = s.repo.Update(func(st *model.DiaryState) error {
			appendLog(st, logEntry)
			return nil
		})
		return logEntry, nil
	}
	if len(targets) > 12 {
		targets = targets[:12]
	}

	var extracted extractionResult
	usedLLM := false
	detail := ""
	if s.cfgSnap != nil && s.llmExtract != nil {
		if cfg := s.cfgSnap(); cfg != nil {
			prompt := buildConsolidationPrompt(targets)
			raw, llmErr := s.llmExtract(ctx, cfg, state.Settings.Model, prompt)
			if llmErr == nil {
				if parsed, parseErr := parseExtractionJSON(raw); parseErr == nil {
					extracted = parsed
					usedLLM = true
				} else {
					detail = "模型返回格式回退为规则提炼"
				}
			} else {
				detail = "未调用模型，已使用规则提炼"
			}
		}
	}
	if !usedLLM {
		extracted = heuristicExtract(targets)
	}

	today := s.todayLocal()
	var logEntry model.DiaryLogEntry
	_, err = s.repo.Update(func(st *model.DiaryState) error {
		created := 0
		updated := 0
		targetSet := map[string]model.DiaryConversation{}
		for _, t := range targets {
			targetSet[t.ID] = t
		}
		for i := range st.Conversations {
			if _, ok := targetSet[st.Conversations[i].ID]; ok {
				st.Conversations[i].Status = "consolidated"
				st.Conversations[i].UpdatedAt = now
			}
		}

		firstTarget := targets[0]
		for _, cand := range extracted.Candidates {
			title := truncateRunes(cand.Title, 100)
			content := truncateRunes(cand.Content, 2000)
			if title == "" || content == "" {
				continue
			}
			dup := false
			for _, existing := range st.Candidates {
				if strings.EqualFold(existing.Title, title) && existing.Status != "rejected" {
					dup = true
					break
				}
			}
			if dup {
				continue
			}
			kind := normalizeCandidateKind(cand.Kind)
			topic := strings.TrimSpace(cand.Topic)
			if topic == "" {
				topic = defaultTopicForKind(kind)
			}
			conf := cand.Confidence
			if conf <= 0 || conf > 1 {
				conf = 0.75
			}
			st.Candidates = append([]model.DiaryCandidate{{
				ID:            newID(),
				Title:         title,
				Content:       content,
				Kind:          kind,
				Topic:         topic,
				Confidence:    conf,
				SourceSession: firstTarget.SessionName,
				SourceExpert:  firstTarget.ExpertName,
				Status:        "pending",
				CreatedAt:     now,
				UpdatedAt:     now,
			}}, st.Candidates...)
			ensureTopicNode(st, topic, "", now)
			created++
		}
		if len(st.Candidates) > maxCandidates {
			st.Candidates = st.Candidates[:maxCandidates]
		}

		for _, item := range extracted.Profile {
			label := truncateRunes(item.Label, 60)
			val := truncateRunes(item.Value, 300)
			if label == "" || val == "" {
				continue
			}
			cat := normalizeProfileCategory(item.Category)
			conf := item.Confidence
			if conf <= 0 || conf > 1 {
				conf = 0.7
			}
			found := false
			for i := range st.Profile {
				if st.Profile[i].Category == cat && strings.EqualFold(st.Profile[i].Label, label) {
					st.Profile[i].Value = val
					st.Profile[i].Confidence = conf
					st.Profile[i].UpdatedAt = now
					found = true
					updated++
					break
				}
			}
			if !found {
				st.Profile = append([]model.DiaryProfileItem{{
					ID:         newID(),
					Category:   cat,
					Label:      label,
					Value:      val,
					Confidence: conf,
					Source:     "auto",
					UpdatedAt:  now,
				}}, st.Profile...)
				created++
			}
		}

		if extracted.Mood != nil && strings.TrimSpace(extracted.Mood.Summary) != "" {
			mood := normalizeMood(extracted.Mood.Mood)
			score := clampScore(extracted.Mood.Score)
			summary := truncateRunes(extracted.Mood.Summary, 400)
			foundMood := false
			for i := range st.Moods {
				if st.Moods[i].Date == today {
					st.Moods[i].Mood = mood
					st.Moods[i].Score = score
					st.Moods[i].Summary = summary
					if len(extracted.Mood.Triggers) > 0 {
						st.Moods[i].Triggers = extracted.Mood.Triggers
					}
					if len(extracted.Mood.Highlights) > 0 {
						st.Moods[i].Highlights = extracted.Mood.Highlights
					}
					st.Moods[i].UpdatedAt = now
					foundMood = true
					updated++
					break
				}
			}
			if !foundMood {
				st.Moods = append([]model.DiaryMoodEntry{{
					ID:            newID(),
					Date:          today,
					Mood:          mood,
					Score:         score,
					Summary:       summary,
					Triggers:      nonNilStrings(extracted.Mood.Triggers),
					Highlights:    nonNilStrings(extracted.Mood.Highlights),
					SourceSession: firstTarget.SessionName,
					CreatedAt:     now,
					UpdatedAt:     now,
				}}, st.Moods...)
				if len(st.Moods) > maxMoods {
					st.Moods = st.Moods[:maxMoods]
				}
				created++
			}
		}

		if st.Settings.ProactiveCareEnabled && extracted.Care != nil && strings.TrimSpace(extracted.Care.Message) != "" {
			careTitle := truncateRunes(extracted.Care.Title, 80)
			if careTitle == "" {
				careTitle = "工作跟进提醒"
			}
			st.CareItems = append([]model.DiaryCareItem{{
				ID:              newID(),
				Title:           careTitle,
				Message:         truncateRunes(extracted.Care.Message, 400),
				Category:        normalizeCareCategory(extracted.Care.Category),
				Reason:          truncateRunes(extracted.Care.Reason, 200),
				SuggestedPrompt: truncateRunes(extracted.Care.SuggestedPrompt, 300),
				Status:          "unread",
				CreatedAt:       now,
				UpdatedAt:       now,
			}}, st.CareItems...)
			if len(st.CareItems) > maxCareItems {
				st.CareItems = st.CareItems[:maxCareItems]
			}
			created++
		}

		st.LastConsolidatedAt = now
		logEntry = model.DiaryLogEntry{
			ID:           newID(),
			Action:       "consolidate",
			Trigger:      trigger,
			Summary:      fmt.Sprintf("已整理 %d 条对话，新增 %d 项、更新 %d 项", len(targets), created, updated),
			Detail:       detail,
			CreatedCount: created,
			UpdatedCount: updated,
			Status:       "success",
			CreatedAt:    now,
		}
		appendLog(st, logEntry)
		return nil
	})
	return logEntry, err
}

// MigrateMemories 将现有全局长期记忆同步纳入记忆树与办公日记统计，保留全部原条目。
func (s *Service) MigrateMemories() (model.DiaryLogEntry, error) {
	memories, err := s.globalMemories()
	if err != nil {
		return model.DiaryLogEntry{}, err
	}
	now := s.nowUTC()
	var logEntry model.DiaryLogEntry
	_, err = s.repo.Update(func(st *model.DiaryState) error {
		linked := map[string]bool{}
		for _, node := range st.Topics {
			for _, id := range node.MemoryIDs {
				linked[id] = true
			}
		}
		added := 0
		for _, m := range memories {
			if linked[m.ID] {
				continue
			}
			topicName := defaultTopicForKind(m.Kind)
			ensureTopicNode(st, topicName, m.ID, now)
			added++
		}
		st.LastMigratedAt = now
		summary := fmt.Sprintf("已检查 %d 条全局长期记忆，新归档 %d 条到记忆树", len(memories), added)
		if len(memories) == 0 {
			summary = "当前没有可迁移的全局长期记忆"
		}
		logEntry = model.DiaryLogEntry{
			ID:           newID(),
			Action:       "migrate",
			Trigger:      "manual",
			Summary:      summary,
			CreatedCount: added,
			Status:       "success",
			CreatedAt:    now,
		}
		appendLog(st, logEntry)
		return nil
	})
	return logEntry, err
}

func (s *Service) UpdateSettings(in model.DiarySettings) (model.DiarySettings, error) {
	if in.IdleSeconds < 10 {
		in.IdleSeconds = 10
	}
	if in.IdleSeconds > 3600 {
		in.IdleSeconds = 3600
	}
	if in.CareIntervalHours < 1 {
		in.CareIntervalHours = 1
	}
	if in.CareIntervalHours > 168 {
		in.CareIntervalHours = 168
	}
	in.Model = strings.TrimSpace(in.Model)
	st, err := s.repo.Update(func(state *model.DiaryState) error {
		state.Settings = in
		return nil
	})
	if err != nil {
		return model.DiarySettings{}, err
	}
	return st.Settings, nil
}

// Candidates CRUD & workflow

func (s *Service) CreateCandidate(in model.DiaryCandidate) (model.DiaryCandidate, error) {
	title := strings.TrimSpace(in.Title)
	content := strings.TrimSpace(in.Content)
	if title == "" || content == "" {
		return model.DiaryCandidate{}, fmt.Errorf("%w: 标题和内容不能为空", ErrInvalid)
	}
	now := s.nowUTC()
	kind := normalizeCandidateKind(in.Kind)
	topic := strings.TrimSpace(in.Topic)
	if topic == "" {
		topic = defaultTopicForKind(kind)
	}
	cand := model.DiaryCandidate{
		ID:            newID(),
		Title:         truncateRunes(title, 120),
		Content:       truncateRunes(content, 4000),
		Kind:          kind,
		Topic:         topic,
		Confidence:    1.0,
		SourceSession: in.SourceSession,
		SourceExpert:  in.SourceExpert,
		Status:        "pending",
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		st.Candidates = append([]model.DiaryCandidate{cand}, st.Candidates...)
		ensureTopicNode(st, topic, "", now)
		return nil
	})
	return cand, err
}

func (s *Service) ApproveCandidate(id string) (model.DiaryCandidate, error) {
	state, err := s.repo.Load()
	if err != nil {
		return model.DiaryCandidate{}, err
	}
	var target *model.DiaryCandidate
	for i := range state.Candidates {
		if state.Candidates[i].ID == id {
			c := state.Candidates[i]
			target = &c
			break
		}
	}
	if target == nil {
		return model.DiaryCandidate{}, ErrNotFound
	}
	memoryID := target.MemoryID
	if s.memories != nil && memoryID == "" {
		memKind := mapKindToGlobalMemory(target.Kind)
		saved, saveErr := s.memories.Save("", model.Memory{
			Title:   truncateRunes(target.Title, 120),
			Content: truncateRunes(target.Content, 4000),
			Kind:    memKind,
		}, "user")
		if errors.Is(saveErr, memory.ErrConflict) {
			// 同名长期记忆已存在时更新其内容。
			if existing, listErr := s.memories.List("", target.Title); listErr == nil {
				for _, m := range existing {
					if strings.EqualFold(m.Title, target.Title) {
						saved, saveErr = s.memories.Save("", model.Memory{
							ID:       m.ID,
							Revision: m.Revision,
							Title:    m.Title,
							Content:  truncateRunes(target.Content, 4000),
							Kind:     memKind,
						}, "user")
						break
					}
				}
			}
		}
		if saveErr != nil {
			return model.DiaryCandidate{}, saveErr
		}
		memoryID = saved.ID
	}
	now := s.nowUTC()
	var updated model.DiaryCandidate
	_, err = s.repo.Update(func(st *model.DiaryState) error {
		for i := range st.Candidates {
			if st.Candidates[i].ID == id {
				st.Candidates[i].Status = "approved"
				st.Candidates[i].MemoryID = memoryID
				st.Candidates[i].UpdatedAt = now
				updated = st.Candidates[i]
				ensureTopicNode(st, updated.Topic, memoryID, now)
				appendLog(st, model.DiaryLogEntry{
					ID:           newID(),
					Action:       "approve",
					Trigger:      "manual",
					Summary:      fmt.Sprintf("已沉淀长期记忆「%s」", truncateRunes(updated.Title, 36)),
					CreatedCount: 1,
					Status:       "success",
					CreatedAt:    now,
				})
				return nil
			}
		}
		return ErrNotFound
	})
	return updated, err
}

func (s *Service) RejectCandidate(id string) (model.DiaryCandidate, error) {
	now := s.nowUTC()
	var updated model.DiaryCandidate
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i := range st.Candidates {
			if st.Candidates[i].ID == id {
				st.Candidates[i].Status = "rejected"
				st.Candidates[i].UpdatedAt = now
				updated = st.Candidates[i]
				appendLog(st, model.DiaryLogEntry{
					ID:        newID(),
					Action:    "reject",
					Trigger:   "manual",
					Summary:   fmt.Sprintf("已忽略候选记忆「%s」", truncateRunes(updated.Title, 36)),
					Status:    "success",
					CreatedAt: now,
				})
				return nil
			}
		}
		return ErrNotFound
	})
	return updated, err
}

func (s *Service) DeleteCandidate(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i, c := range st.Candidates {
			if c.ID == id {
				st.Candidates = append(st.Candidates[:i], st.Candidates[i+1:]...)
				return nil
			}
		}
		return ErrNotFound
	})
	return err
}

// Profile CRUD

func (s *Service) SaveProfileItem(in model.DiaryProfileItem) (model.DiaryProfileItem, error) {
	label := strings.TrimSpace(in.Label)
	val := strings.TrimSpace(in.Value)
	if label == "" || val == "" {
		return model.DiaryProfileItem{}, fmt.Errorf("%w: 标签和内容不能为空", ErrInvalid)
	}
	now := s.nowUTC()
	cat := normalizeProfileCategory(in.Category)
	var saved model.DiaryProfileItem
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		if in.ID == "" {
			saved = model.DiaryProfileItem{
				ID:         newID(),
				Category:   cat,
				Label:      truncateRunes(label, 60),
				Value:      truncateRunes(val, 400),
				Confidence: 1.0,
				Source:     "user",
				UpdatedAt:  now,
			}
			st.Profile = append([]model.DiaryProfileItem{saved}, st.Profile...)
			return nil
		}
		for i := range st.Profile {
			if st.Profile[i].ID == in.ID {
				st.Profile[i].Category = cat
				st.Profile[i].Label = truncateRunes(label, 60)
				st.Profile[i].Value = truncateRunes(val, 400)
				st.Profile[i].Source = "user"
				st.Profile[i].UpdatedAt = now
				saved = st.Profile[i]
				return nil
			}
		}
		return ErrNotFound
	})
	return saved, err
}

func (s *Service) DeleteProfileItem(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i, item := range st.Profile {
			if item.ID == id {
				st.Profile = append(st.Profile[:i], st.Profile[i+1:]...)
				return nil
			}
		}
		return ErrNotFound
	})
	return err
}

// Topics CRUD

func (s *Service) SaveTopic(in model.DiaryTopicNode) (model.DiaryTopicNode, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return model.DiaryTopicNode{}, fmt.Errorf("%w: 主题名称不能为空", ErrInvalid)
	}
	now := s.nowUTC()
	var saved model.DiaryTopicNode
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		if in.ID == "" {
			saved = model.DiaryTopicNode{
				ID:        newID(),
				Name:      truncateRunes(name, 60),
				ParentID:  strings.TrimSpace(in.ParentID),
				Summary:   truncateRunes(in.Summary, 240),
				MemoryIDs: nonNilStrings(in.MemoryIDs),
				UpdatedAt: now,
			}
			st.Topics = append(st.Topics, saved)
			return nil
		}
		for i := range st.Topics {
			if st.Topics[i].ID == in.ID {
				st.Topics[i].Name = truncateRunes(name, 60)
				if in.ParentID != in.ID {
					st.Topics[i].ParentID = strings.TrimSpace(in.ParentID)
				}
				st.Topics[i].Summary = truncateRunes(in.Summary, 240)
				if in.MemoryIDs != nil {
					st.Topics[i].MemoryIDs = in.MemoryIDs
				}
				st.Topics[i].UpdatedAt = now
				saved = st.Topics[i]
				return nil
			}
		}
		return ErrNotFound
	})
	return saved, err
}

func (s *Service) DeleteTopic(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		found := false
		out := make([]model.DiaryTopicNode, 0, len(st.Topics))
		for _, node := range st.Topics {
			if node.ID == id {
				found = true
				continue
			}
			if node.ParentID == id {
				node.ParentID = ""
			}
			out = append(out, node)
		}
		if !found {
			return ErrNotFound
		}
		st.Topics = out
		return nil
	})
	return err
}

// Moods CRUD

func (s *Service) SaveMood(in model.DiaryMoodEntry) (model.DiaryMoodEntry, error) {
	summary := strings.TrimSpace(in.Summary)
	if summary == "" {
		return model.DiaryMoodEntry{}, fmt.Errorf("%w: 情绪记录内容不能为空", ErrInvalid)
	}
	date := strings.TrimSpace(in.Date)
	if date == "" {
		date = s.todayLocal()
	}
	now := s.nowUTC()
	mood := normalizeMood(in.Mood)
	score := clampScore(in.Score)
	var saved model.DiaryMoodEntry
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		if in.ID == "" {
			saved = model.DiaryMoodEntry{
				ID:            newID(),
				Date:          date,
				Mood:          mood,
				Score:         score,
				Summary:       truncateRunes(summary, 1000),
				Triggers:      nonNilStrings(in.Triggers),
				Highlights:    nonNilStrings(in.Highlights),
				SourceSession: in.SourceSession,
				CreatedAt:     now,
				UpdatedAt:     now,
			}
			st.Moods = append([]model.DiaryMoodEntry{saved}, st.Moods...)
			if len(st.Moods) > maxMoods {
				st.Moods = st.Moods[:maxMoods]
			}
			sort.SliceStable(st.Moods, func(i, j int) bool {
				if st.Moods[i].Date != st.Moods[j].Date {
					return st.Moods[i].Date > st.Moods[j].Date
				}
				return st.Moods[i].UpdatedAt > st.Moods[j].UpdatedAt
			})
			return nil
		}
		for i := range st.Moods {
			if st.Moods[i].ID == in.ID {
				st.Moods[i].Date = date
				st.Moods[i].Mood = mood
				st.Moods[i].Score = score
				st.Moods[i].Summary = truncateRunes(summary, 1000)
				st.Moods[i].Triggers = nonNilStrings(in.Triggers)
				st.Moods[i].Highlights = nonNilStrings(in.Highlights)
				st.Moods[i].UpdatedAt = now
				saved = st.Moods[i]
				return nil
			}
		}
		return ErrNotFound
	})
	return saved, err
}

func (s *Service) DeleteMood(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i, item := range st.Moods {
			if item.ID == id {
				st.Moods = append(st.Moods[:i], st.Moods[i+1:]...)
				return nil
			}
		}
		return ErrNotFound
	})
	return err
}

// Conversations delete

func (s *Service) DeleteConversation(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i, item := range st.Conversations {
			if item.ID == id {
				st.Conversations = append(st.Conversations[:i], st.Conversations[i+1:]...)
				return nil
			}
		}
		return ErrNotFound
	})
	return err
}

// Care items CRUD & generation

func (s *Service) SaveCareItem(in model.DiaryCareItem) (model.DiaryCareItem, error) {
	now := s.nowUTC()
	var saved model.DiaryCareItem
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		if in.ID == "" {
			title := strings.TrimSpace(in.Title)
			msg := strings.TrimSpace(in.Message)
			if title == "" || msg == "" {
				return fmt.Errorf("%w: 标题和提醒内容不能为空", ErrInvalid)
			}
			saved = model.DiaryCareItem{
				ID:              newID(),
				Title:           truncateRunes(title, 80),
				Message:         truncateRunes(msg, 400),
				Category:        normalizeCareCategory(in.Category),
				Reason:          truncateRunes(in.Reason, 200),
				SuggestedPrompt: truncateRunes(in.SuggestedPrompt, 300),
				Status:          "unread",
				CreatedAt:       now,
				UpdatedAt:       now,
			}
			st.CareItems = append([]model.DiaryCareItem{saved}, st.CareItems...)
			return nil
		}
		for i := range st.CareItems {
			if st.CareItems[i].ID == in.ID {
				if in.Title != "" {
					st.CareItems[i].Title = truncateRunes(in.Title, 80)
				}
				if in.Message != "" {
					st.CareItems[i].Message = truncateRunes(in.Message, 400)
				}
				if in.Category != "" {
					st.CareItems[i].Category = normalizeCareCategory(in.Category)
				}
				if in.Status != "" {
					st.CareItems[i].Status = normalizeCareStatus(in.Status)
				}
				st.CareItems[i].UpdatedAt = now
				saved = st.CareItems[i]
				return nil
			}
		}
		return ErrNotFound
	})
	return saved, err
}

func (s *Service) DeleteCareItem(id string) error {
	_, err := s.repo.Update(func(st *model.DiaryState) error {
		for i, item := range st.CareItems {
			if item.ID == id {
				st.CareItems = append(st.CareItems[:i], st.CareItems[i+1:]...)
				return nil
			}
		}
		return ErrNotFound
	})
	return err
}

func (s *Service) GenerateCare(ctx context.Context, trigger string) (model.DiaryCareItem, error) {
	if trigger != "auto" && trigger != "manual" {
		trigger = "manual"
	}
	state, err := s.repo.Load()
	if err != nil {
		return model.DiaryCareItem{}, err
	}
	var item model.DiaryCareItem
	now := s.nowUTC()

	// Try LLM first if configured.
	if s.cfgSnap != nil && s.llmExtract != nil {
		if cfg := s.cfgSnap(); cfg != nil {
			prompt := buildCarePrompt(state)
			if raw, llmErr := s.llmExtract(ctx, cfg, state.Settings.Model, prompt); llmErr == nil {
				if parsed, parseErr := parseCareJSON(raw); parseErr == nil && strings.TrimSpace(parsed.Message) != "" {
					item = model.DiaryCareItem{
						ID:              newID(),
						Title:           truncateRunes(parsed.Title, 80),
						Message:         truncateRunes(parsed.Message, 400),
						Category:        normalizeCareCategory(parsed.Category),
						Reason:          truncateRunes(parsed.Reason, 200),
						SuggestedPrompt: truncateRunes(parsed.SuggestedPrompt, 300),
						Status:          "unread",
						CreatedAt:       now,
						UpdatedAt:       now,
					}
				}
			}
		}
	}
	if item.ID == "" {
		item = heuristicCare(state, now)
	}
	if item.Title == "" {
		item.Title = "今日工作关怀"
	}

	_, err = s.repo.Update(func(st *model.DiaryState) error {
		st.CareItems = append([]model.DiaryCareItem{item}, st.CareItems...)
		if len(st.CareItems) > maxCareItems {
			st.CareItems = st.CareItems[:maxCareItems]
		}
		appendLog(st, model.DiaryLogEntry{
			ID:           newID(),
			Action:       "care",
			Trigger:      trigger,
			Summary:      fmt.Sprintf("已生成主动关心「%s」", truncateRunes(item.Title, 36)),
			CreatedCount: 1,
			Status:       "success",
			CreatedAt:    now,
		})
		return nil
	})
	return item, err
}

// Helpers

func ensureTopicNode(st *model.DiaryState, name, memoryID, now string) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	for i := range st.Topics {
		if strings.EqualFold(st.Topics[i].Name, name) {
			if memoryID != "" && !containsString(st.Topics[i].MemoryIDs, memoryID) {
				st.Topics[i].MemoryIDs = append(st.Topics[i].MemoryIDs, memoryID)
				st.Topics[i].UpdatedAt = now
			}
			return
		}
	}
	ids := []string{}
	if memoryID != "" {
		ids = append(ids, memoryID)
	}
	st.Topics = append(st.Topics, model.DiaryTopicNode{
		ID:        newID(),
		Name:      truncateRunes(name, 60),
		MemoryIDs: ids,
		UpdatedAt: now,
	})
}

func containsString(list []string, target string) bool {
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}

func nonNilStrings(list []string) []string {
	if list == nil {
		return []string{}
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if trimmed := strings.TrimSpace(item); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func normalizeCandidateKind(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "fact", "preference", "environment", "goal", "habit", "relationship", "work":
		return strings.ToLower(strings.TrimSpace(kind))
	default:
		return "fact"
	}
}

func mapKindToGlobalMemory(kind string) string {
	switch kind {
	case "preference", "habit":
		return "preference"
	case "environment":
		return "environment"
	default:
		return "fact"
	}
}

func defaultTopicForKind(kind string) string {
	switch kind {
	case "preference", "habit":
		return "个人偏好与习惯"
	case "environment":
		return "工具与环境"
	case "goal":
		return "目标与计划"
	case "relationship":
		return "协作与人脉"
	case "work":
		return "工作项目"
	default:
		return "背景与事实"
	}
}

func normalizeProfileCategory(cat string) string {
	switch strings.ToLower(strings.TrimSpace(cat)) {
	case "identity", "work", "preference", "goal", "style", "habit":
		return strings.ToLower(strings.TrimSpace(cat))
	default:
		return "work"
	}
}

func normalizeMood(mood string) string {
	switch strings.ToLower(strings.TrimSpace(mood)) {
	case "calm", "focused", "happy", "tired", "stressed", "anxious":
		return strings.ToLower(strings.TrimSpace(mood))
	default:
		return "calm"
	}
}

func clampScore(score int) int {
	if score < 1 {
		return 3
	}
	if score > 5 {
		return 5
	}
	return score
}

func normalizeCareCategory(cat string) string {
	switch strings.ToLower(strings.TrimSpace(cat)) {
	case "followup", "wellbeing", "milestone", "reminder":
		return strings.ToLower(strings.TrimSpace(cat))
	default:
		return "followup"
	}
}

func normalizeCareStatus(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "unread", "read", "dismissed", "acted":
		return strings.ToLower(strings.TrimSpace(status))
	default:
		return "read"
	}
}

func buildConsolidationPrompt(targets []model.DiaryConversation) string {
	var b strings.Builder
	b.WriteString("你是办公日记记忆整理助手。请根据以下办公对话记录，提炼可复用的长期记忆候选、用户画像特征、今日情绪摘要以及一条可选的主动关心建议。\n")
	b.WriteString("只输出严格 JSON，不要包含 Markdown 代码块或多余文字，结构如下：\n")
	b.WriteString(`{"candidates":[{"title":"简短标题","content":"可复用的事实或偏好","kind":"fact|preference|work|goal|habit|environment|relationship","topic":"主题名","confidence":0.8}],"profile":[{"category":"identity|work|preference|goal|style|habit","label":"维度","value":"特征描述","confidence":0.8}],"mood":{"mood":"calm|focused|happy|tired|stressed|anxious","score":4,"summary":"今日办公状态简述","triggers":["触发因素"],"highlights":["亮点"]},"care":{"title":"关心标题","message":"简短温和的跟进建议","category":"followup|wellbeing|milestone|reminder","reason":"触发依据","suggestedPrompt":"可直接发给助手的续聊提示"}}`)
	b.WriteString("\n\n对话记录：\n")
	for _, c := range targets {
		b.WriteString(fmt.Sprintf("- [%s] 标题：%s | 专家：%s | 轮次：%d\n  用户：%s\n  助手：%s\n",
			c.Date, c.Title, c.ExpertName, c.Turns, c.UserSnippet, c.AssistantSnippet))
	}
	return b.String()
}

func buildCarePrompt(state model.DiaryState) string {
	var b strings.Builder
	b.WriteString("你是办公助手的主动关心模块。请结合最近办公对话与情绪状态，生成一条克制、实用、不打扰的主动关心提醒。\n")
	b.WriteString("只输出严格 JSON：\n")
	b.WriteString(`{"title":"标题","message":"提醒正文","category":"followup|wellbeing|milestone|reminder","reason":"依据","suggestedPrompt":"可直接发起对话的提示词"}`)
	b.WriteString("\n\n近期对话：\n")
	limit := min(5, len(state.Conversations))
	for i := 0; i < limit; i++ {
		c := state.Conversations[i]
		b.WriteString(fmt.Sprintf("- %s (%s): %s\n", c.Title, c.Date, c.Summary))
	}
	if len(state.Moods) > 0 {
		m := state.Moods[0]
		b.WriteString(fmt.Sprintf("\n最近情绪(%s): %s (评分 %d/5) - %s\n", m.Date, m.Mood, m.Score, m.Summary))
	}
	return b.String()
}

func stripCodeFence(raw string) string {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "```") {
		if idx := strings.Index(raw, "\n"); idx >= 0 {
			raw = raw[idx+1:]
		}
		if end := strings.LastIndex(raw, "```"); end >= 0 {
			raw = raw[:end]
		}
	}
	start := strings.Index(raw, "{")
	end := strings.LastIndex(raw, "}")
	if start >= 0 && end > start {
		return raw[start : end+1]
	}
	return strings.TrimSpace(raw)
}

func parseExtractionJSON(raw string) (extractionResult, error) {
	var res extractionResult
	if err := json.Unmarshal([]byte(stripCodeFence(raw)), &res); err != nil {
		return extractionResult{}, err
	}
	return res, nil
}

func parseCareJSON(raw string) (model.DiaryCareItem, error) {
	var item model.DiaryCareItem
	if err := json.Unmarshal([]byte(stripCodeFence(raw)), &item); err != nil {
		return model.DiaryCareItem{}, err
	}
	return item, nil
}

func heuristicExtract(targets []model.DiaryConversation) extractionResult {
	var res extractionResult
	for _, c := range targets {
		title := c.Title
		if title == "" {
			title = truncateRunes(c.UserSnippet, 28)
		}
		content := c.UserSnippet
		if c.AssistantSnippet != "" {
			content = fmt.Sprintf("关注主题：%s\n要点：%s", truncateRunes(c.UserSnippet, 140), truncateRunes(c.AssistantSnippet, 220))
		}
		topic := c.ExpertName
		if topic == "" {
			topic = "日常办公"
		}
		res.Candidates = append(res.Candidates, struct {
			Title      string  `json:"title"`
			Content    string  `json:"content"`
			Kind       string  `json:"kind"`
			Topic      string  `json:"topic"`
			Confidence float64 `json:"confidence"`
		}{
			Title:      truncateRunes(title, 60),
			Content:    truncateRunes(content, 400),
			Kind:       "work",
			Topic:      topic,
			Confidence: 0.72,
		})
	}
	if len(targets) > 0 {
		first := targets[0]
		res.Mood = &struct {
			Mood       string   `json:"mood"`
			Score      int      `json:"score"`
			Summary    string   `json:"summary"`
			Triggers   []string `json:"triggers"`
			Highlights []string `json:"highlights"`
		}{
			Mood:       "focused",
			Score:      4,
			Summary:    fmt.Sprintf("今天围绕「%s」等 %d 个办公会话持续推进。", truncateRunes(first.Title, 24), len(targets)),
			Triggers:   []string{},
			Highlights: []string{truncateRunes(first.Title, 40)},
		}
	}
	return res
}

func heuristicCare(state model.DiaryState, now string) model.DiaryCareItem {
	pending := 0
	for _, c := range state.Candidates {
		if c.Status == "pending" {
			pending++
		}
	}
	if pending > 0 {
		return model.DiaryCareItem{
			ID:              newID(),
			Title:           fmt.Sprintf("有 %d 条办公记忆待沉淀", pending),
			Message:         "近期对话已自动整理出候选记忆，建议抽空确认入库，让助手在后续办公中更懂你的偏好与上下文。",
			Category:        "reminder",
			Reason:          fmt.Sprintf("当前存在 %d 条待处理候选记忆", pending),
			SuggestedPrompt: "帮我回顾一下最近待沉淀的办公记忆要点，看看哪些值得保留。",
			Status:          "unread",
			CreatedAt:       now,
			UpdatedAt:       now,
		}
	}
	if len(state.Conversations) > 0 {
		latest := state.Conversations[0]
		return model.DiaryCareItem{
			ID:              newID(),
			Title:           fmt.Sprintf("跟进「%s」的进展", truncateRunes(latest.Title, 24)),
			Message:         fmt.Sprintf("上次你在「%s」中推进了相关工作，需要继续整理下一步行动或生成总结吗？", truncateRunes(latest.Title, 28)),
			Category:        "followup",
			Reason:          "基于最近一次办公会话记录",
			SuggestedPrompt: fmt.Sprintf("继续跟进「%s」，帮我梳理下一步待办事项。", truncateRunes(latest.Title, 32)),
			Status:          "unread",
			CreatedAt:       now,
			UpdatedAt:       now,
		}
	}
	return model.DiaryCareItem{
		ID:              newID(),
		Title:           "开启你的办公节奏",
		Message:         "今天可以先梳理 3 件最重要的事，把零碎的文档与沟通交给办公专家协同处理。",
		Category:        "wellbeing",
		Reason:          "每日办公关怀",
		SuggestedPrompt: "帮我规划今天最重要的 3 项工作任务，并按优先级排序。",
		Status:          "unread",
		CreatedAt:       now,
		UpdatedAt:       now,
	}
}

func resolveDiaryModel(cfg *config.Loopra, override string) (config.Channel, config.ModelEntry, bool) {
	if cfg == nil {
		return config.Channel{}, config.ModelEntry{}, false
	}
	if override = strings.TrimSpace(override); override != "" {
		for _, ch := range cfg.ModelChannels {
			for _, entry := range ch.Models {
				if entry.Name == override && ch.BaseURL != "" && ch.APIKey != "" {
					return ch, entry, true
				}
			}
		}
	}
	if ch, entry, ok := cfg.ResolveToolModel(); ok && ch.BaseURL != "" && ch.APIKey != "" {
		return ch, entry, true
	}
	if ch, ok := cfg.ChannelByID(cfg.ModelChannelID); ok && ch.BaseURL != "" && ch.APIKey != "" {
		for _, entry := range ch.Models {
			if entry.Name == cfg.Model {
				return ch, entry, true
			}
		}
		if len(ch.Models) > 0 {
			return ch, ch.Models[0], true
		}
	}
	return config.Channel{}, config.ModelEntry{}, false
}

func callLLM(ctx context.Context, cfg *config.Loopra, modelOverride string, prompt string) (string, error) {
	ch, entry, ok := resolveDiaryModel(cfg, modelOverride)
	if !ok {
		return "", errors.New("no available model channel")
	}
	models := make([]provider.ModelEntry, 0, len(ch.Models))
	for _, m := range ch.Models {
		models = append(models, provider.ModelEntry{
			Name:             m.Name,
			ContextTokens:    m.ContextTokens,
			MaxTokens:        m.MaxTokens,
			ImageInput:       m.ImageInput,
			ReasoningEfforts: m.ReasoningEfforts,
		})
	}
	llm, err := provider.NewLLM(provider.Channel{
		ID:                   ch.ID,
		Name:                 ch.Name,
		BaseURL:              ch.BaseURL,
		APIKey:               ch.APIKey,
		APIProtocol:          ch.APIProtocol,
		SpecialCompatibility: ch.SpecialCompatibility,
		Models:               models,
	}, &provider.Options{
		Model:           entry.Name,
		ReasoningEffort: "none",
	})
	if err != nil {
		return "", err
	}
	outLimit := int32(1536)
	if entry.MaxTokens > 0 && entry.MaxTokens < int(outLimit) {
		outLimit = int32(entry.MaxTokens)
	}
	req := &adkmodel.LLMRequest{
		Contents: []*genai.Content{genai.NewContentFromText(prompt, genai.RoleUser)},
		Config:   &genai.GenerateContentConfig{MaxOutputTokens: outLimit},
	}
	var text strings.Builder
	for resp, err := range llm.GenerateContent(ctx, req, false) {
		if err != nil {
			return "", err
		}
		if resp == nil || resp.Content == nil {
			continue
		}
		for _, part := range resp.Content.Parts {
			if part != nil && !part.Thought {
				text.WriteString(part.Text)
			}
		}
	}
	return text.String(), nil
}
