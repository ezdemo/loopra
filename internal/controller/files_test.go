package controller

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ezdemo/looprax/internal/infrastructure/gitops"
)

func TestFilesImageSearchDelete(t *testing.T) {
	ts, key, _, ws := newGitServer(t)
	_ = key
	os.MkdirAll(filepath.Join(ws, "img"), 0o755)
	image := []byte{0x89, 'P', 'N', 'G', 13, 10, 26, 10}
	os.WriteFile(filepath.Join(ws, "img", "dot.png"), image, 0o644)
	os.WriteFile(filepath.Join(ws, "notes.txt"), []byte("hi"), 0o644)

	req, _ := http.NewRequest("GET", ts.URL+"/api/files/image?path=img/dot.png", nil)
	req.Header.Set("X-Loopra-Key", key)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" || string(raw) != string(image) {
		t.Fatalf("image = %d %s", resp.StatusCode, raw)
	}
	// 拒绝路径逃逸
	code, _ := call(t, ts, http.MethodGet, "/api/files/image?path=../x.png", key, nil)
	if code != http.StatusBadRequest {
		t.Fatal("escape accepted")
	}
	// 按名称搜索
	_, env := call(t, ts, http.MethodGet, "/api/files/search?query=notes", key, nil)
	hits := env["data"].([]any)
	if len(hits) != 1 || hits[0].(map[string]any)["path"] != "notes.txt" {
		t.Fatalf("search = %v", hits)
	}
	// Java 端对空查询返回数量有上限的文件列表。
	code, _ = call(t, ts, http.MethodGet, "/api/files/search", key, nil)
	if code != http.StatusOK {
		t.Fatal("empty query rejected")
	}
	// 删除文件
	_, env = call(t, ts, http.MethodDelete, "/api/files/delete", key,
		map[string]string{"path": "notes.txt"})
	if env["data"] != "已删除" {
		t.Fatalf("delete = %v", env)
	}
	if _, err := os.Stat(filepath.Join(ws, "notes.txt")); !os.IsNotExist(err) {
		t.Fatal("file survived delete")
	}
	// 项目根目录受保护
	code, env = call(t, ts, http.MethodDelete, "/api/files/delete", key,
		map[string]string{"path": "."})
	if code != http.StatusBadRequest || !strings.Contains(env["error"].(string), "根目录") {
		t.Fatalf("root delete = %d %v", code, env)
	}
}

func TestReplyImagesFollowSessionEnvironment(t *testing.T) {
	ts, key, _, ws := newGitServer(t)
	mainImage := []byte{0x89, 'P', 'N', 'G', 13, 10, 26, 10, 'm'}
	branchImage := append(append([]byte(nil), mainImage[:8]...), 'b')
	name := "二维码 result.png"
	if err := os.WriteFile(filepath.Join(ws, name), mainImage, 0o600); err != nil {
		t.Fatal(err)
	}
	run := gitops.Runner{Dir: ws}
	if _, _, err := run.Git(gitops.TimeoutQuery, "add", "-A"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := run.Git(gitops.TimeoutQuery, "commit", "-q", "-m", "seed"); err != nil {
		t.Fatal(err)
	}
	code, env := call(t, ts, http.MethodPost, "/api/git/worktree/create", key,
		map[string]string{"workspaceHash": "git0000001", "sessionName": "image session"})
	if code != http.StatusOK || env["success"] != true {
		t.Fatalf("worktree create: %d %v", code, env)
	}
	_, env = call(t, ts, http.MethodGet, "/api/git/environment?sessionName=image%20session", key, nil)
	current := env["data"].(map[string]any)["currentPath"].(string)
	if err := os.WriteFile(filepath.Join(current, name), branchImage, 0o600); err != nil {
		t.Fatal(err)
	}
	check := func(method, session, path, wantKey string, status int, want []byte) {
		t.Helper()
		query := url.Values{"path": {path}, "sessionName": {session}, "workspaceHash": {"git0000001"}}
		req, err := http.NewRequest(method, ts.URL+"/api/files/image?"+query.Encode(), nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Loopra-Key", wantKey)
		resp, err := ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != status || want != nil && string(raw) != string(want) {
			t.Fatalf("%s %s %s: %d %q", method, session, path, resp.StatusCode, raw)
		}
		if status == http.StatusOK && (resp.Header.Get("Content-Type") != "image/png" || resp.Header.Get("X-Content-Type-Options") != "nosniff") {
			t.Fatalf("image headers: %v", resp.Header)
		}
	}
	check(http.MethodGet, "", name, key, http.StatusOK, mainImage)
	check(http.MethodGet, "local", name, key, http.StatusOK, mainImage)
	check(http.MethodGet, "image session", name, key, http.StatusOK, branchImage)
	check(http.MethodHead, "image session", name, key, http.StatusOK, []byte{})
	check(http.MethodGet, "image session", "../"+name, key, http.StatusBadRequest, nil)
	check(http.MethodGet, "image session", name, "", http.StatusUnauthorized, nil)
	code, env = call(t, ts, http.MethodPut, "/api/sessions/missing/worktree", key, map[string]any{"worktreeMode": true})
	if code != http.StatusOK || env["success"] != true {
		t.Fatalf("worktree mode: %d %v", code, env)
	}
	check(http.MethodGet, "missing", name, key, http.StatusBadRequest, nil)
	if code, _ := call(t, ts, http.MethodPost, "/api/files/open?sessionName=missing&path="+url.QueryEscape(name), key, nil); code != http.StatusBadRequest {
		t.Fatalf("open without worktree: %d", code)
	}
	// An explicit absolute path remains readable even when a worktree is absent.
	outside := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(outside, mainImage, 0o600); err != nil {
		t.Fatal(err)
	}
	check(http.MethodGet, "missing", outside, key, http.StatusOK, mainImage)
	if err := os.Remove(filepath.Join(current, name)); err != nil {
		t.Fatal(err)
	}
	check(http.MethodGet, "image session", name, key, http.StatusBadRequest, nil)
}

func TestFilesMediaStreamingAndDownload(t *testing.T) {
	ts, key, _, ws := newGitServer(t)
	os.MkdirAll(filepath.Join(ws, "media"), 0o755)
	payload := []byte("0123456789abcdef")
	if err := os.WriteFile(filepath.Join(ws, "media", "demo.mp4"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "media", "clip.mp3"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "media", "note.txt"), []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Range request returns 206 Partial Content for video seeking.
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/files/media?path=media/demo.mp4", nil)
	req.Header.Set("X-Loopra-Key", key)
	req.Header.Set("Range", "bytes=4-7")
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent || string(raw) != "4567" || resp.Header.Get("Content-Type") != "video/mp4" {
		t.Fatalf("range media = %d %q %s", resp.StatusCode, raw, resp.Header.Get("Content-Type"))
	}

	// Download query param sets Content-Disposition attachment.
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/files/media?path=media/clip.mp3&download=1", nil)
	req.Header.Set("X-Loopra-Key", key)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(raw) != string(payload) || resp.Header.Get("Content-Type") != "audio/mpeg" || !strings.Contains(resp.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("download media = %d %s %s", resp.StatusCode, resp.Header.Get("Content-Type"), resp.Header.Get("Content-Disposition"))
	}

	// Query ?rk= auth works for native <video>/<audio> and download links without X-Loopra-Key header.
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/files/media?path=media/demo.mp4&rk="+url.QueryEscape(key), nil)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(raw) != string(payload) {
		t.Fatalf("rk media = %d %q", resp.StatusCode, raw)
	}
	req, _ = http.NewRequest(http.MethodHead, ts.URL+"/api/files/media?path=media/demo.mp4&rk="+url.QueryEscape(key), nil)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("head rk media = %d", resp.StatusCode)
	}

	// Rejects unsupported formats and path traversal.
	code, _ := call(t, ts, http.MethodGet, "/api/files/media?path=media/note.txt", key, nil)
	if code != http.StatusBadRequest {
		t.Fatalf("unsupported format = %d", code)
	}
	code, _ = call(t, ts, http.MethodGet, "/api/files/media?path=../secret.mp4", key, nil)
	if code != http.StatusBadRequest {
		t.Fatalf("path traversal = %d", code)
	}
}

func TestFilesRawPreviewStreamingAndDownload(t *testing.T) {
	ts, key, _, ws := newGitServer(t)
	if err := os.MkdirAll(filepath.Join(ws, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	payload := []byte("preview bytes")
	if err := os.WriteFile(filepath.Join(ws, "docs", "report.docx"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "docs", "page.html"), []byte("<script>alert(1)</script>"), 0o644); err != nil {
		t.Fatal(err)
	}
	staticAssets := map[string]string{
		"vector.svg":    "image/svg+xml",
		"captions.vtt":  "text/vtt",
		"preview.woff2": "font/woff2",
	}
	for name := range staticAssets {
		if err := os.WriteFile(filepath.Join(ws, "docs", name), []byte("asset"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/files/raw?path=docs/report.docx&rk="+url.QueryEscape(key), nil)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	wantType := "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	if resp.StatusCode != http.StatusOK || string(raw) != string(payload) || resp.Header.Get("Content-Type") != wantType {
		t.Fatalf("raw preview = %d %q %s", resp.StatusCode, raw, resp.Header.Get("Content-Type"))
	}

	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/files/raw?path=docs/report.docx&download=1", nil)
	req.Header.Set("X-Loopra-Key", key)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("raw download = %d %q", resp.StatusCode, resp.Header.Get("Content-Disposition"))
	}

	for name, wantType := range staticAssets {
		req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/files/raw?path=docs/"+name+"&rk="+url.QueryEscape(key), nil)
		if name == "preview.woff2" {
			req.Header.Set("Origin", "null")
		}
		resp, err = ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != wantType {
			t.Fatalf("raw %s = %d %q", name, resp.StatusCode, resp.Header.Get("Content-Type"))
		}
		if name == "vector.svg" && !strings.Contains(resp.Header.Get("Content-Security-Policy"), "script-src 'none'") {
			t.Fatalf("svg csp = %q", resp.Header.Get("Content-Security-Policy"))
		}
		if name == "preview.woff2" && resp.Header.Get("Access-Control-Allow-Origin") != "null" {
			t.Fatalf("font cors = %q", resp.Header.Get("Access-Control-Allow-Origin"))
		}
	}

	for _, path := range []string{"docs/page.html", "../secret.docx"} {
		code, _ := call(t, ts, http.MethodGet, "/api/files/raw?path="+url.QueryEscape(path), key, nil)
		if code != http.StatusBadRequest {
			t.Fatalf("raw %s = %d", path, code)
		}
	}
}

func TestFilesImageThumbnailDownloadAndRKAuth(t *testing.T) {
	ts, key, _, ws := newGitServer(t)
	if err := os.MkdirAll(filepath.Join(ws, "photos"), 0o755); err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 1200, 800))
	for y := 0; y < 800; y++ {
		for x := 0; x < 1200; x++ {
			img.SetRGBA(x, y, color.RGBA{R: uint8((x*5 + y) % 256), G: uint8((y*11 + x) % 256), B: uint8((x ^ y) % 256), A: 255})
		}
	}
	var origBuf bytes.Buffer
	if err := png.Encode(&origBuf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "photos", "large.png"), origBuf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	// Thumbnail query ?w=480 downscales and flags X-Loopra-Image-Resized: 1.
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/files/image?path=photos/large.png&w=480", nil)
	req.Header.Set("X-Loopra-Key", key)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	thumbBytes, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.Header.Get("X-Loopra-Image-Resized") != "1" {
		t.Fatalf("thumb = %d resized=%q orig=%d thumb=%d", resp.StatusCode, resp.Header.Get("X-Loopra-Image-Resized"), origBuf.Len(), len(thumbBytes))
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(thumbBytes))
	if err != nil || cfg.Width != 480 || cfg.Height != 320 {
		t.Fatalf("thumb dimensions = %dx%d err=%v", cfg.Width, cfg.Height, err)
	}

	// Download query ?download=1 with ?rk= returns full original image with Content-Disposition attachment.
	req, _ = http.NewRequest(http.MethodGet, ts.URL+"/api/files/image?path=photos/large.png&w=480&download=1&rk="+url.QueryEscape(key), nil)
	resp, err = ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	dlBytes, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !bytes.Equal(dlBytes, origBuf.Bytes()) || !strings.Contains(resp.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("download = %d len=%d/%d disp=%q", resp.StatusCode, len(dlBytes), origBuf.Len(), resp.Header.Get("Content-Disposition"))
	}
}
