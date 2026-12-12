package petwin

import (
	"os"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/ezdemo/looprax/internal/repository"
)

func TestDragReversalAndVerticalPoses(t *testing.T) {
	h := Host{dragging: true, pressX: 100, pressY: 200, pressAX: 130, pressAY: 240, motion: dragMotion{x: 100, y: 200}}
	start := time.Now()
	check := func(ms, x, y, row, col int) {
		t.Helper()
		now := start.Add(time.Duration(ms) * time.Millisecond)
		h.followCursor(mygo.Point{X: x, Y: y}, now)
		r, c, wait := h.frameOf(now)
		if r != row || c != col || wait != 0 {
			t.Fatalf("at %dms: row %d col %d wait %v, want %d/%d", ms, r, c, wait, row, col)
		}
		if h.anchorX != x+30 || h.anchorY != y+40 {
			t.Fatalf("grab offset lost at %dms", ms)
		}
	}
	check(0, 190, 200, 1, 0)
	check(80, 160, 201, 2, 1)
	check(90, 161, 200, 2, 1)
	check(100, 162, 160, 4, 1)
	check(180, 162, 140, 4, 2)
	check(190, 161, 161, 4, 3)
	check(270, 161, 176, 4, 4)
	check(440, 161, 176, 0, 0)
	check(450, 179, 176, 1, 0)
}

func TestPetMenuActions(t *testing.T) {
	h := New(t.TempDir(), "")
	h.key(ui.InputEvent{Key: ui.KeyF10, Mods: ui.Shift})
	tt := ui.NewTester(h.popView, panelWidth, controlsExtra)
	tt.SetLocale("zh-Hans")
	if !tt.HasText("100%") || !tt.HasText("重置位置") {
		t.Fatalf("menu: %v", tt.Texts())
	}
	tt.SetDark(true)
	if !h.theme.Dark {
		t.Fatal("theme did not update")
	}
	if err := tt.Click("关闭宠物"); err != nil {
		t.Fatal(err)
	}
	tt.SetSize(panelWidth, confirmExtra)
	if !h.confirm || h.Dismissed() != 0 {
		t.Fatal("close skipped confirmation")
	}
	if err := tt.Click("取消"); err != nil {
		t.Fatal(err)
	}
	tt.SetSize(panelWidth, controlsExtra)
	if h.confirm || !h.controls {
		t.Fatal("cancel did not return to menu")
	}
	tt.Key(0, ui.KeyEscape)
	if h.controls {
		t.Fatal("Escape did not close the menu")
	}
	h.input(ui.InputEvent{Kind: ui.InputPointerDown, Button: 1})
	tt.SetLocale("en")
	if err := tt.Click("Turn off pet"); err != nil {
		t.Fatal(err)
	}
	tt.SetSize(panelWidth, confirmExtra)
	if err := tt.Click("Turn off"); err != nil {
		t.Fatal(err)
	}
	if h.controls || h.Dismissed() != 1 {
		t.Fatal("confirmation did not dismiss exactly once")
	}
}

func TestScaleIsCommittedOnRelease(t *testing.T) {
	h := New(t.TempDir(), "")
	h.controls = true
	tt := ui.NewTester(h.popView, panelWidth, controlsExtra)
	tt.SetLocale("zh-Hans")
	tt.Press(80, 92)
	tt.Move(160, 92)
	if !h.scaleDirty || h.scale <= 0.55 {
		t.Fatalf("slider scale %v dirty %v", h.scale, h.scaleDirty)
	}
	if _, err := os.Stat(h.positionPath()); !os.IsNotExist(err) {
		t.Fatalf("unexpected write while dragging: %v", err)
	}
	tt.Release(160, 92)
	h.writes.Wait()
	if doc := repository.ReadObject(h.positionPath()); h.scaleDirty || doc["scale"] != h.scale {
		t.Fatalf("release: %v dirty %v", doc, h.scaleDirty)
	}
}

func TestOrderedAnchorSaves(t *testing.T) {
	h := New(t.TempDir(), "")
	h.frameW, h.frameH = h.petBox()
	if err := repository.WriteJSON(h.positionPath(), map[string]any{"x": 10, "unknown": "keep"}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 100; i++ {
		h.anchorX, h.anchorY = i, -i
		h.persistAnchor()
		if i == 30 {
			h.persistScale(0.75)
		}
	}
	h.writes.Wait()
	doc := repository.ReadObject(h.positionPath())
	if doc["desktopX"] != 99.0 || doc["desktopY"] != -99.0 || doc["scale"] != 0.75 || doc["x"] != 10.0 || doc["unknown"] != "keep" {
		t.Fatalf("saved position: %v", doc)
	}
}
