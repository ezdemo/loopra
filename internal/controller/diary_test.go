package controller

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/ezdemo/looprax/internal/model"
)

func doDiaryReq(t *testing.T, client *http.Client, url, key, method, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Loopra-Key", key)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestDiaryRoutesEndToEnd(t *testing.T) {
	ts, key, s, _ := parityServer(t, "")
	if _, err := s.memories.Save("", model.Memory{
		Title:   "文档格式偏好",
		Content: "结论先行，用短表格呈现。",
		Kind:    "preference",
	}, "user"); err != nil {
		t.Fatal(err)
	}

	// 1. Overview & snapshot GET
	resp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/snapshot", key, http.MethodGet, "")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET snapshot = %d", resp.StatusCode)
	}
	var snapEnvelope struct {
		Success bool                `json:"success"`
		Data    model.DiarySnapshot `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&snapEnvelope); err != nil {
		t.Fatal(err)
	}
	if !snapEnvelope.Success || snapEnvelope.Data.Overview.Stats.LongTermCount != 1 {
		t.Fatalf("unexpected snapshot: %+v", snapEnvelope)
	}

	// 2. Migrate existing global memories
	migResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/migrate", key, http.MethodPost, "")
	migResp.Body.Close()
	if migResp.StatusCode != http.StatusOK {
		t.Fatalf("POST migrate = %d", migResp.StatusCode)
	}

	// 3. Create candidate -> approve
	candResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/candidates", key, http.MethodPost,
		`{"title":"周会时间","content":"每周二上午 10 点同步","kind":"work","topic":"会议"}`)
	if candResp.StatusCode != http.StatusOK {
		t.Fatalf("POST candidate = %d", candResp.StatusCode)
	}
	var candEnvelope struct {
		Data model.DiaryCandidate `json:"data"`
	}
	if err := json.NewDecoder(candResp.Body).Decode(&candEnvelope); err != nil {
		t.Fatal(err)
	}
	candResp.Body.Close()

	approveResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/candidates/"+candEnvelope.Data.ID+"/approve", key, http.MethodPost, "")
	approveResp.Body.Close()
	if approveResp.StatusCode != http.StatusOK {
		t.Fatalf("POST approve = %d", approveResp.StatusCode)
	}

	// 4. Mood, profile, care generate, settings update
	moodResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/moods", key, http.MethodPost,
		`{"mood":"focused","score":4,"summary":"专注推进办公日记功能"}`)
	moodResp.Body.Close()
	if moodResp.StatusCode != http.StatusOK {
		t.Fatalf("POST mood = %d", moodResp.StatusCode)
	}

	careResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/care/generate", key, http.MethodPost, "")
	careResp.Body.Close()
	if careResp.StatusCode != http.StatusOK {
		t.Fatalf("POST care/generate = %d", careResp.StatusCode)
	}

	setResp := doDiaryReq(t, ts.Client(), ts.URL+"/api/office-diary/settings", key, http.MethodPut,
		`{"enabled":true,"autoCapture":true,"autoConsolidate":true,"idleSeconds":120,"proactiveCareEnabled":true,"careIntervalHours":12}`)
	setResp.Body.Close()
	if setResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT settings = %d", setResp.StatusCode)
	}
}
