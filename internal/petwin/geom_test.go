package petwin

import (
	"math"
	"testing"
)

func TestAtlasGridMatchesPetdexSheets(t *testing.T) {
	cellW, cellH, cols, rows := atlasGrid(1536, 1872)
	if cellW != 192 || cellH != 208 || cols != 8 || rows != 9 {
		t.Fatalf("grid = %d×%d, %d cols, %d rows", cellW, cellH, cols, rows)
	}
}

func TestSpriteSizeAndWindowOrigin(t *testing.T) {
	width, height := spriteSize(0.55)
	if math.Abs(width-79.2) > 0.001 || math.Abs(height-85.8) > 0.001 {
		t.Fatalf("sprite = %v×%v", width, height)
	}
	frameW, frameH := frameSize(0.55, 0)
	originX, originY := windowOrigin(200, 200, frameW, frameH)
	if originX != 200-frameW || originY != 200-frameH {
		t.Fatalf("origin = %d,%d for %d×%d", originX, originY, frameW, frameH)
	}
	wide, tall := frameSize(0.55, controlsExtra)
	if wide != panelWidth || tall <= frameH {
		t.Fatalf("panel frame = %d×%d", wide, tall)
	}
}

func TestFrameColumnWrapsWithThePagePet(t *testing.T) {
	if frameColumn("idle", 279) != 0 || frameColumn("idle", 280) != 1 || frameColumn("idle", 1100) != 0 {
		t.Fatal("idle frames drifted")
	}
	if frameColumn("running", 820) != 0 {
		t.Fatal("running frame did not wrap")
	}
}

func TestBubbleLeavesThePetWhereItIs(t *testing.T) {
	petW, petH := frameSize(0.55, 0)
	const anchorX, anchorY = 1000, 800
	petX, petY := windowOrigin(anchorX, anchorY, petW, petH)
	popX, popY := popOrigin(petX, petY, petW, petH, panelWidth, speechExtra)
	if petX != anchorX-petW || petY != anchorY-petH {
		t.Fatalf("pet origin = %d,%d", petX, petY)
	}
	if againX, againY := windowOrigin(anchorX, anchorY, petW, petH); againX != petX || againY != petY {
		t.Fatalf("anchor changed to %d,%d", againX, againY)
	}
	if popX+panelWidth != petX+petW || popY+speechExtra+popGap != petY {
		t.Fatalf("pop = %d,%d pet = %d,%d %dx%d", popX, popY, petX, petY, petW, petH)
	}
	if popY+speechExtra > petY {
		t.Fatal("bubble overlaps the pet")
	}
}

func TestClampKeepsACornerAndAnEdge(t *testing.T) {
	x, y := defaultOrigin(rect{0, 0, 1920, 1080}, 100, 120)
	if x != 1796 || y != 936 {
		t.Fatalf("corner = %d,%d", x, y)
	}
	x, y = clampToAreas(900, 10, 100, 80, 48, []rect{{0, 0, 800, 600}})
	if x != 752 || y != 10 {
		t.Fatalf("right edge = %d,%d", x, y)
	}
	x, y = clampToAreas(100, 100, 80, 80, 48, []rect{{0, 0, 800, 600}})
	if x != 100 || y != 100 {
		t.Fatalf("inside moved to %d,%d", x, y)
	}
	x, y = clampToAreas(3, 4, 80, 80, 48, nil)
	if x != 3 || y != 4 {
		t.Fatalf("empty areas changed the point to %d,%d", x, y)
	}
}

func TestRestingOriginRecoversOnlyOffscreenPets(t *testing.T) {
	areas := []rect{{20, 40, 1000, 800}, {-800, 40, 800, 600}}
	for _, tc := range []struct{ x, y, wantX, wantY int }{
		{1020, 100, 480, 390},
		{200, -61, 480, 390},
		{-1100, 500, 480, 390},
		{-640, 90, -640, 90},
		{1000, 300, 940, 300},
		{100, 820, 100, 740},
	} {
		x, y := restingOrigin(tc.x, tc.y, 80, 100, areas)
		if x != tc.wantX || y != tc.wantY {
			t.Errorf("(%d,%d) -> (%d,%d), want (%d,%d)", tc.x, tc.y, x, y, tc.wantX, tc.wantY)
		}
	}
	h := Host{areas: areas, anchorX: -400, anchorY: 200}
	h.areas = h.areas[:1]
	if x, y := h.petOrigin(80, 100); x != 480 || y != 390 {
		t.Fatalf("unplugged screen: %d,%d", x, y)
	}
	if x, y := restingOrigin(500, 300, 80, 100, nil); x != 500 || y != 300 {
		t.Fatalf("lost anchor without displays: %d,%d", x, y)
	}
}

func TestPopupFitsPetDisplay(t *testing.T) {
	areas := []rect{{0, 0, 800, 600}, {-640, 30, 640, 480}}
	for _, tc := range []struct {
		pet  rect
		x, y int
	}{
		{rect{0, 0, 80, 90}, 0, 98},
		{rect{-640, 30, 80, 90}, -640, 128},
		{rect{-80, 420, 80, 90}, -240, 202},
		{rect{720, 510, 80, 90}, 560, 292},
	} {
		if x, y := popupPosition(tc.pet, 240, 210, areas); x != tc.x || y != tc.y {
			t.Errorf("%v: popup at %d,%d", tc.pet, x, y)
		}
	}
}
