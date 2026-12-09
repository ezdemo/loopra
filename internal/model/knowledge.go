package model

type KnowledgeSettings struct {
	Enabled       bool   `json:"enabled"`
	Backend       string `json:"backend"`
	ChannelID     string `json:"channelId"`
	Model         string `json:"model"`
	ChunkSize     int    `json:"chunkSize"`
	ChunkOverlap  int    `json:"chunkOverlap"`
	TopK          int    `json:"topK"`
	ContextBudget int    `json:"contextBudget"`
}

type KnowledgeBaseInput struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	DefaultOpen bool   `json:"defaultOpen"`
}

type KnowledgeBase struct {
	ID string `json:"id"`
	KnowledgeBaseInput
	Documents int `json:"documents"`
	Ready     int `json:"ready"`
}

type KnowledgeDocument struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Size       int    `json:"size"`
	Status     string `json:"status"`
	ChunkCount int    `json:"chunkCount"`
	Error      string `json:"error,omitempty"`
}

type KnowledgeHit struct {
	BaseID     string  `json:"baseId"`
	Base       string  `json:"base"`
	DocumentID string  `json:"documentId"`
	Document   string  `json:"document"`
	Chunk      int     `json:"chunk"`
	Text       string  `json:"text"`
	Score      float64 `json:"score"`
}
