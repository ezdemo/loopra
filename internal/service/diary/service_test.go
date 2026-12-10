package diary

import (
	"context"
	"testing"
	"time"

	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/model/config"
	"github.com/ezdemo/looprax/internal/repository"
	"github.com/ezdemo/looprax/internal/service/memory"
)

func newTestDiaryService(t *testing.T) (*Service, *memory.Service) {
	t.Helper()
	home := t.TempDir()
	memSvc := memory.NewService(repository.NewMemoryRepository(home))
	svc := NewService(repository.NewDiaryRepository(home), memSvc, func() *config.Loopra { return nil })
	fixed := time.Date(2026, 12, 10, 10, 0, 0, 0, time.Local)
	svc.now = func() time.Time { return fixed }
	t.Cleanup(svc.Close)
	return svc, memSvc
}

func TestCaptureConsolidateAndApproveToGlobalMemory(t *testing.T) {
	svc, memSvc := newTestDiaryService(t)
	// Disable auto timer so test runs deterministically.
	_, err := svc.UpdateSettings(model.DiarySettings{
		Enabled: true, AutoCapture: true, AutoConsolidate: false, IdleSeconds: 60, ProactiveCareEnabled: true, CareIntervalHours: 24,
	})
	if err != nil {
		t.Fatal(err)
	}

	svc.CaptureTurn("sess-1", "agent_office_1", "通用办公", "周报整理", "帮我总结本周产品上线进度", "本周完成了办公日记和定时任务优化。")

	snap, err := svc.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	if snap.Overview.Stats.ConversationCount != 1 {
		t.Fatalf("expected 1 conversation, got %d", snap.Overview.Stats.ConversationCount)
	}
	if len(snap.Overview.DailyTurns) != 7 || snap.Overview.DailyTurns[6].Count != 1 {
		t.Fatalf("expected today's turn count 1, got %+v", snap.Overview.DailyTurns)
	}

	// Consolidate with heuristic fallback (cfgSnap returns nil).
	logEntry, err := svc.Consolidate(context.Background(), "manual")
	if err != nil {
		t.Fatal(err)
	}
	if logEntry.Status != "success" || logEntry.CreatedCount < 1 {
		t.Fatalf("unexpected consolidate log: %+v", logEntry)
	}

	snap, err = svc.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	if snap.Overview.Stats.PendingCount != 1 {
		t.Fatalf("expected 1 pending candidate, got %d", snap.Overview.Stats.PendingCount)
	}
	if len(snap.State.Moods) != 1 {
		t.Fatalf("expected 1 mood entry from consolidation, got %d", len(snap.State.Moods))
	}

	// Approve candidate -> writes into global memory.Service.
	candID := snap.State.Candidates[0].ID
	approved, err := svc.ApproveCandidate(candID)
	if err != nil {
		t.Fatal(err)
	}
	if approved.Status != "approved" || approved.MemoryID == "" {
		t.Fatalf("expected approved candidate with memoryID, got %+v", approved)
	}

	globalMems, err := memSvc.List("", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(globalMems) != 1 || globalMems[0].ID != approved.MemoryID {
		t.Fatalf("expected global memory synced, got %+v", globalMems)
	}

	overview, err := svc.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if overview.Stats.LongTermCount != 1 || overview.Stats.ConsolidatedCount != 1 || overview.Stats.PendingCount != 0 {
		t.Fatalf("unexpected overview stats: %+v", overview.Stats)
	}
}

func TestMigrateExistingGlobalMemoriesAndCRUD(t *testing.T) {
	svc, memSvc := newTestDiaryService(t)
	if _, err := memSvc.Save("", model.Memory{
		Title:   "偏好简洁表格",
		Content: "汇报优先用短表格列出重点",
		Kind:    "preference",
	}, "user"); err != nil {
		t.Fatal(err)
	}

	logEntry, err := svc.MigrateMemories()
	if err != nil {
		t.Fatal(err)
	}
	if logEntry.CreatedCount != 1 {
		t.Fatalf("expected 1 migrated memory, got %+v", logEntry)
	}

	// Profile CRUD
	p, err := svc.SaveProfileItem(model.DiaryProfileItem{Category: "work", Label: "岗位", Value: "产品经理"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SaveProfileItem(model.DiaryProfileItem{ID: p.ID, Category: "work", Label: "岗位", Value: "高级产品经理"}); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteProfileItem(p.ID); err != nil {
		t.Fatal(err)
	}

	// Mood CRUD
	mood, err := svc.SaveMood(model.DiaryMoodEntry{Mood: "happy", Score: 5, Summary: "今天效率很高", Highlights: []string{"完成评审"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteMood(mood.ID); err != nil {
		t.Fatal(err)
	}

	// Topic CRUD
	topic, err := svc.SaveTopic(model.DiaryTopicNode{Name: "Q4 规划", Summary: "季度重点"})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteTopic(topic.ID); err != nil {
		t.Fatal(err)
	}

	// Care generation & status update
	care, err := svc.GenerateCare(context.Background(), "manual")
	if err != nil {
		t.Fatal(err)
	}
	if care.Status != "unread" {
		t.Fatalf("expected unread care, got %+v", care)
	}
	updatedCare, err := svc.SaveCareItem(model.DiaryCareItem{ID: care.ID, Status: "read"})
	if err != nil {
		t.Fatal(err)
	}
	if updatedCare.Status != "read" {
		t.Fatalf("expected read care, got %+v", updatedCare)
	}
}
