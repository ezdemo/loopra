package petwin

import "time"

type dragDirection int

const (
	dragRight dragDirection = iota
	dragLeft
	dragUp
	dragDown
	dragStep  = 75 * time.Millisecond
	dragPause = 160 * time.Millisecond
)

type dragMotion struct {
	x, y           int
	direction      dragDirection
	started, moved time.Time
}

// Use recent movement for the pose, independently of the grab offset.
// Accumulate small deltas so slow movement works without reacting to jitter.
func (d *dragMotion) move(x, y int, now time.Time) {
	dx, dy := x-d.x, y-d.y
	if max(absInt(dx), absInt(dy)) < 2 {
		return
	}
	dir := dragRight
	if absInt(dy) > absInt(dx) {
		dir = dragDown
		if dy < 0 {
			dir = dragUp
		}
	} else if dx < 0 {
		dir = dragLeft
	}
	// A horizontal reversal swaps rows at the same point in the stride.
	if d.moved.IsZero() || now.Sub(d.moved) >= dragPause ||
		(dir != d.direction && (dir >= dragUp || d.direction >= dragUp)) {
		d.started = now
	}
	d.x, d.y, d.direction, d.moved = x, y, dir, now
}

func (d dragMotion) frame(now time.Time) (row, col int) {
	if now.Sub(d.moved) >= dragPause {
		return animations["idle"].row, 0
	}
	step := int(max(0, now.Sub(d.started)) / dragStep)
	// The atlas has one jump row. Use its lift and landing poses separately.
	switch d.direction {
	case dragUp:
		return animations["jumping"].row, 1 + min(step, 1)
	case dragDown:
		return animations["jumping"].row, 3 + min(step, 1)
	case dragLeft:
		return animations["running-left"].row, step % 8
	default:
		return animations["running-right"].row, step % 8
	}
}
