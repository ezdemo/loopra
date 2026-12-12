package petwin

import (
	"strings"

	"github.com/egoist/mygo/ui"
)

var (
	closeIcon = menuIcon("M6 6l12 12M6 18L18 6")
	resetIcon = menuIcon("M3 4v6h6 M3.5 10a8.5 8.5 0 1 1 1.5 7")
	powerIcon = menuIcon("M12 2v9 M6 5.5a9 9 0 1 0 12 0")
)

func menuIcon(path string) *ui.SVG {
	return ui.MustParseSVG([]byte(`<svg viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="` + path + `"/></svg>`))
}

func menuButton(c *ui.Context, label string) ui.Element {
	b := ui.ButtonBase(c).Label(label).Radius(7).Cursor(ui.CursorPointer)
	if b.Pressed() {
		b.Background(c.Theme().SurfacePressed)
	} else if b.Hovered() {
		b.Background(c.Theme().SurfaceHover)
	}
	return b
}

func (h *Host) menu(c *ui.Context) {
	if c.Shortcut(0, ui.KeyEscape) {
		h.dismissOverlay()
		return
	}
	t := c.Theme()
	local := func(zh, en string) string {
		if strings.HasPrefix(c.Locale(), "en") {
			return en
		}
		return zh
	}
	_, height, _ := h.popBox()
	panel := ui.Column(c).Size(panelWidth-12, float32(height-12)).Padding(8).Radius(14).
		Background(h.paper).Border(1, t.Border).Shadow(0, 2, 6, 0, ui.RGBA(0, 0, 0, 0.16))
	panel.Children(func() {
		if h.confirm {
			ui.Column(c).Padding(6).Gap(6).Children(func() {
				ui.Text(c, local("关闭宠物？", "Turn off pet?")).FontSize(15).FontWeight(600)
				ui.Text(c, local("可在宠物设置中重新开启。", "Turn it back on in Pet settings.")).FontSize(13).TextColor(t.TextMuted)
			})
			ui.Spacer(c)
			ui.Row(c).Justify(ui.End).Gap(8).Children(func() {
				if ui.Button(c.Key("cancel"), local("取消", "Cancel")).AutoFocus().Clicked() {
					h.confirm = false
					h.relayout()
				}
				if ui.Button(c.Key("off"), local("关闭", "Turn off")).TextColor(t.Danger).Clicked() {
					h.dismiss()
				}
			})
			return
		}
		ui.Row(c).Height(34).PaddingX(4).Gap(8).Children(func() {
			if h.bitmap != nil && h.cellW > 0 && h.cellH > 0 {
				ui.Box(c).Size(28, 30).Shrink(0).Draw(func(p *ui.Painter, r ui.Rect) {
					p.ImageRegion(h.bitmap, ui.Rect{W: float32(h.cellW), H: float32(h.cellH)}, r, ui.ImageOptions{})
				})
			}
			ui.Text(c, h.displayName()).Grow(1).MinWidth(0).SingleLine().FontWeight(600).FontSize(15)
			close := menuButton(c.Key("collapse"), local("收起菜单", "Dismiss menu")).Size(26, 26)
			close.Children(func() { ui.Icon(c, closeIcon).Size(16, 16).TextColor(t.TextMuted) })
			if close.Clicked() {
				h.dismissOverlay()
			}
		})
		size := local("宠物大小", "Pet size")
		ui.Column(c).Padding(10, 8).Gap(5).Children(func() {
			ui.Row(c).Children(func() {
				ui.Text(c, size).FontSize(13)
				ui.Spacer(c)
				ui.Textf(c, "%.0f%%", h.scale/0.55*100).FontSize(13).TextColor(t.TextMuted)
			})
			slider := ui.Slider(c.Key("size"), &h.scale, 0.25, 1.25).Step(0.01).Label(size).AutoFocus()
			if slider.Changed() {
				h.scale = clampScale(h.scale)
				h.scaleDirty = true
				h.relayout()
				c.Invalidate()
			}
			if !slider.Pressed() && h.scaleDirty {
				h.commitScale()
				h.relayout()
			}
		})
		ui.Divider(c)
		ui.Spacer(c)
		reset := local("重置位置", "Reset position")
		b := menuButton(c.Key("reset"), reset).Height(36).PaddingX(9).Justify(ui.Start).Gap(10)
		b.Children(func() {
			ui.Icon(c, resetIcon).Size(16, 16)
			ui.Text(c, reset).FontSize(14)
			ui.Spacer(c)
			ui.Text(c, "Home").FontSize(12).TextColor(t.TextMuted)
		})
		if b.Clicked() || c.Shortcut(0, ui.KeyHome) {
			h.dismissOverlay()
			h.resetOrigin()
		}
		off := local("关闭宠物", "Turn off pet")
		b = menuButton(c.Key("turn-off"), off).Height(36).PaddingX(9).Justify(ui.Start).Gap(10).TextColor(t.Danger)
		b.Children(func() {
			ui.Icon(c, powerIcon).Size(16, 16)
			ui.Text(c, off).FontSize(14)
		})
		if b.Clicked() {
			h.confirm = true
			h.relayout()
		}
	})
}

func (h *Host) commitScale() {
	if h.scaleDirty {
		h.scaleDirty = false
		h.persistScale(h.scale)
	}
}
