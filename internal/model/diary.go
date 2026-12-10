package model

// DiarySettings 控制办公日记的自动捕获、空闲提炼和主动关心行为。
type DiarySettings struct {
	Enabled              bool   `json:"enabled"`
	AutoCapture          bool   `json:"autoCapture"`
	AutoConsolidate      bool   `json:"autoConsolidate"`
	IdleSeconds          int    `json:"idleSeconds"`
	Model                string `json:"model"`
	ProactiveCareEnabled bool   `json:"proactiveCareEnabled"`
	CareIntervalHours    int    `json:"careIntervalHours"`
}

func DefaultDiarySettings() DiarySettings {
	return DiarySettings{
		Enabled:              true,
		AutoCapture:          true,
		AutoConsolidate:      true,
		IdleSeconds:          180,
		Model:                "",
		ProactiveCareEnabled: true,
		CareIntervalHours:    24,
	}
}

// DiaryConversation 记录从办公会话捕获的对话记忆摘要与轮次。
type DiaryConversation struct {
	ID               string `json:"id"`
	SessionName      string `json:"sessionName"`
	WorkspaceHash    string `json:"workspaceHash"`
	ExpertName       string `json:"expertName"`
	Title            string `json:"title"`
	Summary          string `json:"summary"`
	UserSnippet      string `json:"userSnippet"`
	AssistantSnippet string `json:"assistantSnippet"`
	Turns            int    `json:"turns"`
	Status           string `json:"status"` // captured | consolidated | ignored
	Date             string `json:"date"`   // YYYY-MM-DD (local)
	CreatedAt        string `json:"createdAt"`
	UpdatedAt        string `json:"updatedAt"`
}

// DiaryCandidate 是待沉淀或已沉淀的候选长期记忆。
type DiaryCandidate struct {
	ID            string  `json:"id"`
	Title         string  `json:"title"`
	Content       string  `json:"content"`
	Kind          string  `json:"kind"` // fact | preference | environment | goal | habit | relationship | work
	Topic         string  `json:"topic"`
	Confidence    float64 `json:"confidence"`
	SourceSession string  `json:"sourceSession"`
	SourceExpert  string  `json:"sourceExpert"`
	Status        string  `json:"status"` // pending | approved | rejected
	MemoryID      string  `json:"memoryId,omitempty"`
	CreatedAt     string  `json:"createdAt"`
	UpdatedAt     string  `json:"updatedAt"`
}

// DiaryTopicNode 是记忆树中的主题节点，关联若干长期记忆。
type DiaryTopicNode struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	ParentID  string   `json:"parentId,omitempty"`
	Summary   string   `json:"summary"`
	MemoryIDs []string `json:"memoryIds"`
	UpdatedAt string   `json:"updatedAt"`
}

// DiaryProfileItem 是用户画像中的一条结构化特征。
type DiaryProfileItem struct {
	ID         string  `json:"id"`
	Category   string  `json:"category"` // identity | work | preference | goal | style | habit
	Label      string  `json:"label"`
	Value      string  `json:"value"`
	Confidence float64 `json:"confidence"`
	Source     string  `json:"source"` // auto | user
	UpdatedAt  string  `json:"updatedAt"`
}

// DiaryMoodEntry 记录每日或阶段性的办公情绪日记。
type DiaryMoodEntry struct {
	ID            string   `json:"id"`
	Date          string   `json:"date"` // YYYY-MM-DD
	Mood          string   `json:"mood"` // calm | focused | happy | tired | stressed | anxious
	Score         int      `json:"score"`
	Summary       string   `json:"summary"`
	Triggers      []string `json:"triggers"`
	Highlights    []string `json:"highlights"`
	SourceSession string   `json:"sourceSession,omitempty"`
	CreatedAt     string   `json:"createdAt"`
	UpdatedAt     string   `json:"updatedAt"`
}

// DiaryLogEntry 记录每次捕获、提炼、迁移、沉淀或主动关心操作。
type DiaryLogEntry struct {
	ID           string `json:"id"`
	Action       string `json:"action"`  // capture | consolidate | migrate | approve | reject | care | mood | profile
	Trigger      string `json:"trigger"` // auto | manual
	Summary      string `json:"summary"`
	Detail       string `json:"detail,omitempty"`
	CreatedCount int    `json:"createdCount"`
	UpdatedCount int    `json:"updatedCount"`
	Status       string `json:"status"` // success | skipped | failed
	Error        string `json:"error,omitempty"`
	CreatedAt    string `json:"createdAt"`
}

// DiaryCareItem 是主动关心生成的提醒或跟进建议。
type DiaryCareItem struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	Message         string `json:"message"`
	Category        string `json:"category"` // followup | wellbeing | milestone | reminder
	Reason          string `json:"reason"`
	SuggestedPrompt string `json:"suggestedPrompt"`
	Status          string `json:"status"` // unread | read | dismissed | acted
	CreatedAt       string `json:"createdAt"`
	UpdatedAt       string `json:"updatedAt"`
}

// DiaryState 是办公日记的完整持久化状态。
type DiaryState struct {
	Version            int                 `json:"version"`
	Settings           DiarySettings       `json:"settings"`
	Conversations      []DiaryConversation `json:"conversations"`
	Candidates         []DiaryCandidate    `json:"candidates"`
	Topics             []DiaryTopicNode    `json:"topics"`
	Profile            []DiaryProfileItem  `json:"profile"`
	Moods              []DiaryMoodEntry    `json:"moods"`
	Logs               []DiaryLogEntry     `json:"logs"`
	CareItems          []DiaryCareItem     `json:"careItems"`
	DailyTurns         map[string]int      `json:"dailyTurns"`
	LastConsolidatedAt string              `json:"lastConsolidatedAt,omitempty"`
	LastMigratedAt     string              `json:"lastMigratedAt,omitempty"`
}

type DiaryDayPoint struct {
	Date  string `json:"date"`
	Label string `json:"label"`
	Count int    `json:"count"`
}

type DiaryTypeCount struct {
	Kind  string `json:"kind"`
	Count int    `json:"count"`
}

type DiaryStats struct {
	LongTermCount     int `json:"longTermCount"`
	TopicCount        int `json:"topicCount"`
	ConversationCount int `json:"conversationCount"`
	PendingCount      int `json:"pendingCount"`
	ConsolidatedCount int `json:"consolidatedCount"`
	UnreadCareCount   int `json:"unreadCareCount"`
}

// DiaryOverview 是概览页与办公首页所需的汇总视图。
type DiaryOverview struct {
	Stats              DiaryStats       `json:"stats"`
	Running            bool             `json:"running"`
	Enabled            bool             `json:"enabled"`
	LastConsolidatedAt string           `json:"lastConsolidatedAt,omitempty"`
	DailyTurns         []DiaryDayPoint  `json:"dailyTurns"`
	DailyMemoryGrowth  []DiaryDayPoint  `json:"dailyMemoryGrowth"`
	MemoryTypes        []DiaryTypeCount `json:"memoryTypes"`
	RecentCare         []DiaryCareItem  `json:"recentCare"`
}

// DiarySnapshot 同时返回办公日记状态、概览和当前关联的全局长期记忆。
type DiarySnapshot struct {
	Overview DiaryOverview `json:"overview"`
	State    DiaryState    `json:"state"`
	Memories []Memory      `json:"memories"`
}
