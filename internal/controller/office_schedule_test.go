package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/ezdemo/looprax/adk/session/jsonl"
	"github.com/ezdemo/looprax/internal/service/schedule"
)

func officeScheduleModel(t *testing.T) *httptest.Server {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"office done\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	t.Cleanup(upstream.Close)
	return upstream
}

func createOfficeSchedule(t *testing.T, ts *httptest.Server, key string, body map[string]any) string {
	t.Helper()
	code, env := call(t, ts, http.MethodPost, "/api/schedules?workspaceHash="+officeWorkspace, key, body)
	if code != http.StatusOK || env["success"] != true {
		t.Fatalf("create office schedule = %d %v", code, env)
	}
	return env["data"].(map[string]any)["id"].(string)
}

func runOfficeSchedule(t *testing.T, ts *httptest.Server, key, id string) map[string]any {
	t.Helper()
	code, env := call(t, ts, http.MethodPost, "/api/schedules/"+id+"/run?workspaceHash="+officeWorkspace, key, nil)
	if code != http.StatusOK || env["success"] != true {
		t.Fatalf("run office schedule = %d %v", code, env)
	}
	code, env = call(t, ts, http.MethodGet, "/api/schedules/"+id+"?workspaceHash="+officeWorkspace, key, nil)
	if code != http.StatusOK || env["success"] != true {
		t.Fatalf("get office schedule = %d %v", code, env)
	}
	task := env["data"].(map[string]any)
	runs := task["runs"].([]any)
	if len(runs) != 1 {
		t.Fatalf("office schedule runs = %v", task)
	}
	return runs[0].(map[string]any)
}

func TestOfficeSchedulesUseCentralStore(t *testing.T) {
	ts, key, s, home := parityServer(t, "")
	id := createOfficeSchedule(t, ts, key, map[string]any{
		"name": "办公整理", "message": "整理办公资料", "sessionMode": "independent", "intervalSec": 3600, "enabled": false,
	})
	persisted := schedule.NewStore(schedule.Path(home, officeWorkspace))
	if len(persisted.Load()) != 1 || persisted.Load()[0].ID != id {
		t.Fatalf("central office schedules = %#v", persisted.Load())
	}
	if got := len(s.tasks.List()); got != 0 {
		t.Fatalf("project schedules = %d", got)
	}
}

func TestOfficeScheduleRunDelegatesToOfficeExpert(t *testing.T) {
	upstream := officeScheduleModel(t)
	ts, key, s, home := parityServer(t, upstream.URL+"/v1")

	writer := "agent_office_writer"
	writerRuntime, err := s.projectRuntime(writer)
	if err != nil {
		t.Fatal(err)
	}
	existing, err := jsonl.NewOfficeID(writer)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writerRuntime.resolveSessionSettings(existing, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := writerRuntime.materializeOffice(existing); err != nil {
		t.Fatal(err)
	}

	existingID := createOfficeSchedule(t, ts, key, map[string]any{
		"name": "整理已有会话", "message": "继续整理", "sessionMode": "existing", "sessionName": existing, "intervalSec": 3600, "enabled": false,
	})
	run := runOfficeSchedule(t, ts, key, existingID)
	if run["status"] != "completed" || run["workspaceHash"] != writer || run["sessionName"] != existing {
		raw, _ := json.Marshal(run)
		t.Fatalf("existing office run = %s", raw)
	}

	independentID := createOfficeSchedule(t, ts, key, map[string]any{
		"name": "新建办公会话", "message": "起草周报", "sessionMode": "independent", "intervalSec": 3600, "enabled": false,
	})
	run = runOfficeSchedule(t, ts, key, independentID)
	sessionName, _ := run["sessionName"].(string)
	if run["status"] != "completed" || run["workspaceHash"] != "agent_office_general" || jsonl.OfficeDir(home, "agent_office_general", sessionName) == "" {
		raw, _ := json.Marshal(run)
		t.Fatalf("independent office run = %s", raw)
	}
	if info, err := os.Stat(filepath.Join(home, "work", sessionName)); err != nil || !info.IsDir() {
		t.Fatalf("office session folder = %v", err)
	}
}
