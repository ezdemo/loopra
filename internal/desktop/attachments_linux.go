package desktop

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/egoist/mygo"
)

func registerAttachments(b *Attachments) {
	b.drop = mygo.NewEvent[attachmentDrop]("loopra:attachment-drop")
	mygo.BindAs("DesktopAttachments", &attachmentService{bridge: b})
}

// WebKitGTK disables DOM file access for external drops (WebKit bug 323277).
// Read the native GTK selection only after an external drop, never a URI list
// supplied by page JavaScript. Each drop creates a single-use, window-scoped
// grant that the composer can claim over the trusted MyGo bridge.
type gtkAttachmentWindow struct {
	win     *mygo.Window
	onDrop  func(*mygo.Window, []string, int, int)
	onHover func(*mygo.Window, int, int, bool)
	context uintptr
	x, y    int
}

type gtkList struct {
	data       uintptr
	next, prev *gtkList
}

const gtkDragCopy = 1 << 1 // GDK_ACTION_COPY

var gtkAttachments struct {
	once                          sync.Once
	err                           error
	windows                       map[uintptr]*gtkAttachmentWindow // GTK main thread only.
	motion, leave, drop, received uintptr                          // Callbacks are allocated once.
	containerType                 func() uintptr
	webViewType                   func() uintptr
	isType                        func(uintptr, uintptr) bool
	children                      func(uintptr) *gtkList
	freeList                      func(*gtkList)
	connect                       func(uintptr, string, uintptr, uintptr, uintptr, uint32) uint64
	stopSignal                    func(uintptr, string)
	targets                       func(uintptr) *gtkList
	actions                       func(uintptr) uint32
	sourceWidget                  func(uintptr) uintptr
	atom                          func(string, bool) uintptr
	status                        func(uintptr, uint32, uint32)
	getData                       func(uintptr, uintptr, uintptr, uint32)
	finish                        func(uintptr, bool, bool, uint32)
	selectionTarget               func(uintptr) uintptr
	selectionData                 func(uintptr) *byte
	selectionLength               func(uintptr) int32
}

func loadAttachmentGTK() {
	gtkAttachments.windows = make(map[uintptr]*gtkAttachmentWindow)
	libs := []struct {
		names    []string
		bindings map[string]any
	}{
		{[]string{"libgtk-3.so.0"}, map[string]any{
			"gtk_container_get_type":        &gtkAttachments.containerType,
			"gtk_container_get_children":    &gtkAttachments.children,
			"gtk_drag_get_source_widget":    &gtkAttachments.sourceWidget,
			"gtk_drag_get_data":             &gtkAttachments.getData,
			"gtk_drag_finish":               &gtkAttachments.finish,
			"gtk_selection_data_get_target": &gtkAttachments.selectionTarget,
			"gtk_selection_data_get_data":   &gtkAttachments.selectionData,
			"gtk_selection_data_get_length": &gtkAttachments.selectionLength,
		}},
		{[]string{"libgdk-3.so.0"}, map[string]any{
			"gdk_drag_context_list_targets": &gtkAttachments.targets,
			"gdk_drag_context_get_actions":  &gtkAttachments.actions,
			"gdk_atom_intern":               &gtkAttachments.atom,
			"gdk_drag_status":               &gtkAttachments.status,
		}},
		{[]string{"libgobject-2.0.so.0"}, map[string]any{
			"g_type_check_instance_is_a":     &gtkAttachments.isType,
			"g_signal_connect_data":          &gtkAttachments.connect,
			"g_signal_stop_emission_by_name": &gtkAttachments.stopSignal,
		}},
		{[]string{"libglib-2.0.so.0"}, map[string]any{"g_list_free": &gtkAttachments.freeList}},
		{[]string{"libwebkit2gtk-4.1.so.0", "libwebkit2gtk-4.0.so.37"}, map[string]any{"webkit_web_view_get_type": &gtkAttachments.webViewType}},
	}
	for _, lib := range libs {
		var handle uintptr
		for _, name := range lib.names {
			handle, gtkAttachments.err = purego.Dlopen(name, purego.RTLD_NOW|purego.RTLD_LOCAL)
			if gtkAttachments.err == nil {
				break
			}
		}
		if gtkAttachments.err != nil {
			return
		}
		for name, target := range lib.bindings {
			address, err := purego.Dlsym(handle, name)
			if err != nil {
				gtkAttachments.err = err
				return
			}
			purego.RegisterFunc(target, address)
		}
	}
	gtkAttachments.motion = purego.NewCallback(func(widget, context uintptr, x, y int32, time uint32, _ uintptr) bool {
		state := gtkAttachments.windows[widget]
		if state == nil || !externalFileDrag(context) {
			return false
		}
		gtkAttachments.status(context, gtkDragCopy, time)
		state.onHover(state.win, int(x), int(y), true)
		return true
	})
	gtkAttachments.leave = purego.NewCallback(func(widget, context uintptr, time uint32, _ uintptr) {
		if state := gtkAttachments.windows[widget]; state != nil {
			state.onHover(state.win, 0, 0, false)
		}
	})
	gtkAttachments.drop = purego.NewCallback(func(widget, context uintptr, x, y int32, time uint32, _ uintptr) bool {
		state := gtkAttachments.windows[widget]
		if state == nil || !externalFileDrag(context) {
			return false
		}
		state.context, state.x, state.y = context, int(x), int(y)
		gtkAttachments.getData(widget, context, gtkAttachments.atom("text/uri-list", false), time)
		return true
	})
	gtkAttachments.received = purego.NewCallback(func(widget, context uintptr, x, y int32, selection uintptr, info, time uint32, _ uintptr) {
		state := gtkAttachments.windows[widget]
		if state == nil || state.context != context || gtkAttachments.selectionTarget(selection) != gtkAttachments.atom("text/uri-list", false) {
			return
		}
		state.context = 0
		gtkAttachments.stopSignal(widget, "drag-data-received")
		var paths []string
		length := gtkAttachments.selectionLength(selection)
		data := gtkAttachments.selectionData(selection)
		if length > 0 && length <= 1024*1024 && data != nil {
			paths = nativeDropPaths(string(unsafe.Slice(data, int(length))))
		}
		gtkAttachments.finish(context, len(paths) > 0, false, time)
		state.onHover(state.win, 0, 0, false)
		state.onDrop(state.win, paths, state.x, state.y)
	})
}

func externalFileDrag(context uintptr) bool {
	if gtkAttachments.sourceWidget(context) != 0 {
		return false // Includes drags fabricated by this WebView's JavaScript.
	}
	if gtkAttachments.actions(context)&gtkDragCopy == 0 {
		return false
	}
	target := gtkAttachments.atom("text/uri-list", false)
	for item := gtkAttachments.targets(context); item != nil; item = item.next {
		if item.data == target {
			return true
		}
	}
	return false
}

func findAttachmentWebView(widget uintptr) uintptr {
	if widget == 0 {
		return 0
	}
	if gtkAttachments.isType(widget, gtkAttachments.webViewType()) {
		return widget
	}
	if !gtkAttachments.isType(widget, gtkAttachments.containerType()) {
		return 0
	}
	children := gtkAttachments.children(widget)
	defer gtkAttachments.freeList(children)
	for item := children; item != nil; item = item.next {
		if web := findAttachmentWebView(item.data); web != 0 {
			return web
		}
	}
	return 0
}

func installAttachmentDrop(win *mygo.Window, onDrop func(*mygo.Window, []string, int, int), onHover func(*mygo.Window, int, int, bool)) error {
	gtkAttachments.once.Do(loadAttachmentGTK)
	if gtkAttachments.err != nil {
		return gtkAttachments.err
	}
	widget := findAttachmentWebView(win.NativeHandle())
	if widget == 0 {
		return errors.New("WebKitGTK view not found")
	}
	gtkAttachments.windows[widget] = &gtkAttachmentWindow{win: win, onDrop: onDrop, onHover: onHover}
	win.OnClosed(func() { delete(gtkAttachments.windows, widget) })
	for name, callback := range map[string]uintptr{
		"drag-motion": gtkAttachments.motion, "drag-leave": gtkAttachments.leave,
		"drag-drop": gtkAttachments.drop, "drag-data-received": gtkAttachments.received,
	} {
		if gtkAttachments.connect(widget, name, callback, 0, 0, 0) == 0 {
			delete(gtkAttachments.windows, widget)
			return fmt.Errorf("cannot connect %s", name)
		}
	}
	return nil
}

func nativeDropPaths(data string) []string {
	var paths []string
	for _, line := range strings.Split(strings.TrimRight(data, "\x00"), "\n") {
		if path := nativeFileURI(strings.TrimSpace(line)); path != "" {
			paths = append(paths, path)
		}
	}
	return paths
}
