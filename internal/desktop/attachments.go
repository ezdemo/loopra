//go:build linux

package desktop

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/egoist/mygo"

	"github.com/ezdemo/looprax/internal/infrastructure/logging"
)

const maxNativeFileSize = 30 * 1024 * 1024
const maxNativeImageSize = 5 * 1024 * 1024
const maxNativeFiles = 20 // Composer accepts ten images and ten documents.

type nativeAttachment struct {
	Name string `json:"name"`
	Type string `json:"type"`
	Data []byte `json:"data"`
}

type nativeAttachmentResult struct {
	File  *nativeAttachment `json:"file,omitempty"`
	Error string            `json:"error,omitempty"`
}

type attachmentDrop struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
}

type attachmentWindow struct {
	origin string
	id     string
	paths  []string
	until  time.Time
}

// Attachments bridges file data that WebKitGTK withholds from DOM paste/drop.
// A drop grants only the paths received from a native, external drag session.
type Attachments struct {
	mu      sync.Mutex
	windows map[*mygo.Window]*attachmentWindow
	drop    *mygo.Event[attachmentDrop]
}

func NewAttachments() *Attachments {
	b := &Attachments{windows: make(map[*mygo.Window]*attachmentWindow)}
	registerAttachments(b)
	return b
}

func (b *Attachments) Attach(win *mygo.Window, origin string) {
	b.mu.Lock()
	b.windows[win] = &attachmentWindow{origin: origin}
	b.mu.Unlock()
	win.OnClosed(func() {
		b.mu.Lock()
		delete(b.windows, win)
		b.mu.Unlock()
	})
	win.Page().OnWillNavigate(func(*mygo.NavigateEvent) {
		b.mu.Lock()
		if state := b.windows[win]; state != nil {
			state.id, state.paths = "", nil
		}
		b.mu.Unlock()
	})
	if err := installAttachmentDrop(win, b.offerDrop, b.dragOver); err != nil {
		logging.Errorf("desktop", "native file drop: %v", err)
	}
}

func (b *Attachments) dragOver(win *mygo.Window, x, y int, active bool) {
	if b.drop == nil {
		return
	}
	kind := "leave"
	if active {
		kind = "over"
	}
	if err := b.drop.Emit(win, attachmentDrop{Kind: kind, X: x, Y: y}); err != nil {
		logging.Debugf("desktop", "file drag event: %v", err)
	}
}

func (b *Attachments) offerDrop(win *mygo.Window, paths []string, x, y int) {
	if len(paths) == 0 || b.drop == nil {
		return
	}
	id := rand.Text()
	b.mu.Lock()
	state := b.windows[win]
	if state != nil {
		state.id, state.paths, state.until = id, paths, time.Now().Add(30*time.Second)
	}
	b.mu.Unlock()
	if state != nil {
		if err := b.drop.Emit(win, attachmentDrop{Kind: "drop", ID: id, X: x, Y: y}); err != nil {
			logging.Errorf("desktop", "file drop event: %v", err)
		}
	}
}

// Keep the bound service separate so Attach and its native window argument are
// never exposed over IPC. All operations are scoped to the calling main page.
type attachmentService struct{ bridge *Attachments }

func (s *attachmentService) caller(ctx context.Context) (*mygo.Window, error) {
	win := mygo.CallerWindow(ctx)
	page := mygo.CallerPage(ctx)
	if win == nil || page == nil || page != win.Page() {
		return nil, errors.New("attachment bridge requires the desktop workbench")
	}
	s.bridge.mu.Lock()
	state := s.bridge.windows[win]
	origin := ""
	if state != nil {
		origin = state.origin
	}
	s.bridge.mu.Unlock()
	location, err := url.Parse(page.URL())
	if err != nil || origin == "" || location.Scheme+"://"+location.Host != origin {
		return nil, errors.New("attachment bridge requires the desktop workbench origin")
	}
	return win, nil
}

func (s *attachmentService) ReadClipboardImage(ctx context.Context) (*nativeAttachment, error) {
	if _, err := s.caller(ctx); err != nil {
		return nil, err
	}
	data := mygo.Clipboard.ReadImage()
	if len(data) == 0 {
		return nil, nil
	}
	if len(data) > maxNativeImageSize {
		return nil, errors.New("剪贴板图片超过大小限制（5MB）")
	}
	return &nativeAttachment{Name: "clipboard-" + rand.Text() + ".png", Type: "image/png", Data: data}, nil
}

func (s *attachmentService) ReadDroppedFiles(ctx context.Context, id string, out *mygo.Channel[nativeAttachmentResult]) error {
	win, err := s.caller(ctx)
	if err != nil {
		return err
	}
	s.bridge.mu.Lock()
	state := s.bridge.windows[win]
	var paths []string
	if state != nil && id != "" && state.id == id {
		if time.Now().Before(state.until) {
			paths = state.paths
		}
		state.id, state.paths = "", nil
	}
	s.bridge.mu.Unlock()
	if len(paths) == 0 {
		return errors.New("文件拖放已失效，请重新拖入")
	}
	return sendNativeAttachments(ctx, paths, out.Send)
}

func sendNativeAttachments(ctx context.Context, paths []string, send func(nativeAttachmentResult) error) error {
	if len(paths) > maxNativeFiles {
		return fmt.Errorf("一次最多拖入 %d 个文件", maxNativeFiles)
	}
	for _, path := range paths {
		if err := ctx.Err(); err != nil {
			return err
		}
		file, err := readNativeAttachment(path)
		result := nativeAttachmentResult{File: &file}
		if err != nil {
			result = nativeAttachmentResult{Error: fmt.Sprintf("%s：%v", filepath.Base(path), err)}
		}
		if err := send(result); err != nil {
			return err
		}
	}
	return nil
}

func readNativeAttachment(path string) (nativeAttachment, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nativeAttachment{}, errors.New("无法读取文件")
	}
	if !info.Mode().IsRegular() {
		return nativeAttachment{}, errors.New("请拖入普通文件")
	}
	if info.Size() > maxNativeFileSize {
		return nativeAttachment{}, errors.New("文件超过大小限制（30MB）")
	}
	// Opening with O_NONBLOCK avoids hanging if a file is replaced with a
	// named pipe between Stat and Open. Check the opened descriptor as well.
	file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nativeAttachment{}, errors.New("无法打开文件")
	}
	info, err = file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nativeAttachment{}, errors.Join(errors.New("请拖入普通文件"), file.Close())
	}
	kind := mime.TypeByExtension(filepath.Ext(path))
	limit := maxNativeFileSize
	if strings.HasPrefix(kind, "image/") {
		limit = maxNativeImageSize
	}
	data, readErr := io.ReadAll(io.LimitReader(file, int64(limit)+1))
	closeErr := file.Close()
	if err := errors.Join(readErr, closeErr); err != nil {
		return nativeAttachment{}, errors.New("无法读取文件内容")
	}
	if len(data) > limit {
		return nativeAttachment{}, fmt.Errorf("文件超过大小限制（%dMB）", limit>>20)
	}
	if kind == "" {
		kind = http.DetectContentType(data)
	}
	return nativeAttachment{Name: filepath.Base(path), Type: kind, Data: data}, nil
}

func nativeFileURI(raw string) string {
	uri, err := url.Parse(raw)
	if err != nil || uri.Scheme != "file" || uri.User != nil || (uri.Host != "" && uri.Host != "localhost") || uri.ForceQuery || uri.RawQuery != "" || uri.Fragment != "" || !filepath.IsAbs(uri.Path) || strings.ContainsRune(uri.Path, 0) {
		return ""
	}
	return uri.Path
}
