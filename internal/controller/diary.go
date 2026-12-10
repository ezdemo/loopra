package controller

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/service/diary"
)

func diaryFailure(w http.ResponseWriter, err error) {
	status, reason := http.StatusInternalServerError, "diary_storage_failed"
	switch {
	case errors.Is(err, diary.ErrInvalid):
		status, reason = http.StatusBadRequest, "invalid_diary_request"
	case errors.Is(err, diary.ErrNotFound):
		status, reason = http.StatusNotFound, "diary_not_found"
	}
	writeFailReason(w, status, err.Error(), reason)
}

func decodeDiaryJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
	if err := dec.Decode(dst); err != nil {
		diaryFailure(w, diary.ErrInvalid)
		return false
	}
	if dec.Decode(new(any)) != io.EOF {
		diaryFailure(w, diary.ErrInvalid)
		return false
	}
	return true
}

func (s *Controller) diaryOverviewController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	overview, err := s.diary.Overview()
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, overview)
}

func (s *Controller) diarySnapshotController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	snap, err := s.diary.Snapshot()
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, snap)
}

func (s *Controller) diaryConsolidateController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	entry, err := s.diary.Consolidate(r.Context(), "manual")
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, entry)
}

func (s *Controller) diaryMigrateController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	entry, err := s.diary.MigrateMemories()
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, entry)
}

func (s *Controller) diarySettingsController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	var in model.DiarySettings
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	saved, err := s.diary.UpdateSettings(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryProfileController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.diary.DeleteProfileItem(r.PathValue("id")); err != nil {
			diaryFailure(w, err)
			return
		}
		writeOK(w, http.StatusOK, "画像项已删除")
		return
	}
	var in model.DiaryProfileItem
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	if id := r.PathValue("id"); id != "" {
		in.ID = id
	}
	saved, err := s.diary.SaveProfileItem(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryTopicsController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.diary.DeleteTopic(r.PathValue("id")); err != nil {
			diaryFailure(w, err)
			return
		}
		writeOK(w, http.StatusOK, "主题已删除")
		return
	}
	var in model.DiaryTopicNode
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	if id := r.PathValue("id"); id != "" {
		in.ID = id
	}
	saved, err := s.diary.SaveTopic(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryMoodsController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.diary.DeleteMood(r.PathValue("id")); err != nil {
			diaryFailure(w, err)
			return
		}
		writeOK(w, http.StatusOK, "情绪记录已删除")
		return
	}
	var in model.DiaryMoodEntry
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	if id := r.PathValue("id"); id != "" {
		in.ID = id
	}
	saved, err := s.diary.SaveMood(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryCandidatesController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.diary.DeleteCandidate(r.PathValue("id")); err != nil {
			diaryFailure(w, err)
			return
		}
		writeOK(w, http.StatusOK, "候选记忆已删除")
		return
	}
	var in model.DiaryCandidate
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	saved, err := s.diary.CreateCandidate(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryCandidateApproveController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	saved, err := s.diary.ApproveCandidate(r.PathValue("id"))
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryCandidateRejectController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	saved, err := s.diary.RejectCandidate(r.PathValue("id"))
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryConversationsController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if err := s.diary.DeleteConversation(r.PathValue("id")); err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, "对话记录已删除")
}

func (s *Controller) diaryCareController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	if r.Method == http.MethodDelete {
		if err := s.diary.DeleteCareItem(r.PathValue("id")); err != nil {
			diaryFailure(w, err)
			return
		}
		writeOK(w, http.StatusOK, "关心提醒已删除")
		return
	}
	var in model.DiaryCareItem
	if !decodeDiaryJSON(w, r, &in) {
		return
	}
	if id := r.PathValue("id"); id != "" {
		in.ID = id
	}
	saved, err := s.diary.SaveCareItem(in)
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, saved)
}

func (s *Controller) diaryCareGenerateController(w http.ResponseWriter, r *http.Request) {
	if s.diary == nil {
		writeFail(w, http.StatusServiceUnavailable, "办公日记未初始化")
		return
	}
	item, err := s.diary.GenerateCare(r.Context(), "manual")
	if err != nil {
		diaryFailure(w, err)
		return
	}
	writeOK(w, http.StatusOK, item)
}

func (s *Controller) captureOfficeDiaryTurn(sessionName, userMessage string) {
	if s.diary == nil || !s.officeExpert() || sessionName == "" {
		return
	}
	workspaceHash := ""
	if s.agent != nil {
		workspaceHash = s.agent.App()
	}
	expertName := ""
	if s.profile != nil {
		expertName = s.profile.Name
	}
	msgs := s.sessionMessages(context.Background(), sessionName)
	title := s.sessionDisplayTitle(sessionName, msgs)
	assistantText := ""
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i]["role"] == "assistant" {
			if text, ok := msgs[i]["content"].(string); ok && strings.TrimSpace(text) != "" {
				assistantText = text
				break
			}
		}
	}
	s.diary.CaptureTurn(sessionName, workspaceHash, expertName, title, titleSource(userMessage), assistantText)
}
