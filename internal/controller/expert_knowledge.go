package controller

import (
	"fmt"
	"strings"

	agentctx "google.golang.org/adk/v2/agent"
	"google.golang.org/adk/v2/tool/functiontool"

	"github.com/ezdemo/looprax/internal/service/customagent"
	"github.com/ezdemo/looprax/internal/service/tools"
)

const (
	expertKnowledgeReadTool   = "expert_knowledge_read"
	expertKnowledgeSearchTool = "expert_knowledge_search"
)

func (s *Controller) expertKnowledgeFiles() []customagent.KnowledgeFile {
	if s.profile == nil || s.agentStore == nil {
		return nil
	}
	files, err := s.agentStore.ListKnowledge(s.profile.ID)
	if err != nil || len(files) == 0 {
		return nil
	}
	return files
}

func (s *Controller) expertKnowledgeBlock() string {
	files := s.expertKnowledgeFiles()
	if len(files) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n\n当前专家自带 Markdown 知识库（位于专家目录 knowledge/）。回答涉及这些主题的问题前，请用 ")
	b.WriteString(expertKnowledgeReadTool)
	b.WriteString(" 按路径读取对应文件，或用 ")
	b.WriteString(expertKnowledgeSearchTool)
	b.WriteString(" 检索：\n")
	for _, f := range files {
		fmt.Fprintf(&b, "- %s", f.Path)
		if f.Title != "" {
			fmt.Fprintf(&b, " — %s", f.Title)
		}
		if f.Excerpt != "" {
			fmt.Fprintf(&b, "：%s", f.Excerpt)
		}
		b.WriteByte('\n')
	}
	return b.String()
}

func (s *Controller) turnExpertKnowledgeTools() []tools.Tool {
	files := s.expertKnowledgeFiles()
	if len(files) == 0 {
		return nil
	}
	expertID := s.profile.ID
	store := s.agentStore

	type readInput struct {
		Path string `json:"path" jsonschema:"专家 knowledge/ 目录内的 Markdown 文件相对路径，例如 guide.md"`
	}
	readTool, err := functiontool.New[readInput, map[string]any](functiontool.Config{
		Name:        expertKnowledgeReadTool,
		Description: "读取当前专家自带 Markdown 知识库（knowledge/）中的指定文件全文。",
	}, func(_ agentctx.Context, in readInput) (map[string]any, error) {
		content, err := store.ReadKnowledge(expertID, in.Path)
		if err != nil {
			return nil, err
		}
		return map[string]any{"path": in.Path, "content": content}, nil
	})
	if err != nil {
		return nil
	}

	type searchInput struct {
		Query string `json:"query" jsonschema:"要在当前专家 Markdown 知识库中检索的关键词"`
	}
	searchTool, err := functiontool.New[searchInput, map[string]any](functiontool.Config{
		Name:        expertKnowledgeSearchTool,
		Description: "按关键词检索当前专家自带 Markdown 知识库（knowledge/），返回匹配文件路径与片段。",
	}, func(_ agentctx.Context, in searchInput) (map[string]any, error) {
		hits, err := store.SearchKnowledge(expertID, in.Query, 8)
		if err != nil {
			return nil, err
		}
		return map[string]any{"hits": hits}, nil
	})
	if err != nil {
		return nil
	}

	return []tools.Tool{
		{Tool: readTool, Meta: tools.Metadata{Name: readTool.Name(), Description: readTool.Description(), ReadOnly: true, AutoApprove: true, Chat: true}},
		{Tool: searchTool, Meta: tools.Metadata{Name: searchTool.Name(), Description: searchTool.Description(), ReadOnly: true, AutoApprove: true, Chat: true}},
	}
}
