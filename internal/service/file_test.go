package service

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

func TestFileImageValidation(t *testing.T) {
	root := t.TempDir()
	service := NewFileService()
	for _, item := range []struct {
		name string
		data []byte
	}{
		{"text.png", []byte("not an image")},
		{"unsafe.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)},
	} {
		if err := os.WriteFile(filepath.Join(root, item.name), item.data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	file, err := os.Create(filepath.Join(root, "large.png"))
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Truncate((5 << 20) + 1); err != nil {
		file.Close()
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{".", "missing.png", "text.png", "unsafe.svg", "large.png", "../escape.png"} {
		t.Run(path, func(t *testing.T) {
			if _, _, err := service.Image(root, path); err == nil {
				t.Fatalf("accepted %q", path)
			}
		})
	}
}

func TestResizeImageThumbnail(t *testing.T) {
	// Opaque 1600x900 PNG with gradient noise so resizing meaningfully shrinks it.
	opaque := image.NewRGBA(image.Rect(0, 0, 1600, 900))
	for y := 0; y < 900; y++ {
		for x := 0; x < 1600; x++ {
			opaque.SetRGBA(x, y, color.RGBA{R: uint8((x*7 + y) % 256), G: uint8((y*13 + x) % 256), B: uint8((x ^ y) % 256), A: 255})
		}
	}
	var opaqueBuf bytes.Buffer
	if err := png.Encode(&opaqueBuf, opaque); err != nil {
		t.Fatal(err)
	}
	thumb, mimeType, resized := ResizeImageThumbnail(opaqueBuf.Bytes(), "image/png", 480)
	if !resized || mimeType != "image/jpeg" {
		t.Fatalf("opaque thumbnail: resized=%v mime=%s orig=%d thumb=%d", resized, mimeType, opaqueBuf.Len(), len(thumb))
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(thumb))
	if err != nil || cfg.Width != 480 || cfg.Height != 270 {
		t.Fatalf("opaque thumb dimensions = %dx%d err=%v", cfg.Width, cfg.Height, err)
	}

	// Small image is returned unchanged without resizing.
	small := image.NewRGBA(image.Rect(0, 0, 120, 80))
	var smallBuf bytes.Buffer
	if err := png.Encode(&smallBuf, small); err != nil {
		t.Fatal(err)
	}
	out, outMime, wasResized := ResizeImageThumbnail(smallBuf.Bytes(), "image/png", 480)
	if wasResized || outMime != "image/png" || !bytes.Equal(out, smallBuf.Bytes()) {
		t.Fatalf("small image should stay unchanged: resized=%v mime=%s", wasResized, outMime)
	}

	// Transparent image stays PNG when resized.
	alpha := image.NewNRGBA(image.Rect(0, 0, 1000, 1000))
	for y := 0; y < 1000; y++ {
		for x := 0; x < 1000; x++ {
			a := uint8(255)
			if x < 100 {
				a = 0
			}
			alpha.SetNRGBA(x, y, color.NRGBA{R: uint8((x * 3) % 256), G: uint8((y * 5) % 256), B: uint8((x + y) % 256), A: a})
		}
	}
	var alphaBuf bytes.Buffer
	if err := png.Encode(&alphaBuf, alpha); err != nil {
		t.Fatal(err)
	}
	alphaThumb, alphaMime, alphaResized := ResizeImageThumbnail(alphaBuf.Bytes(), "image/png", 300)
	if !alphaResized || alphaMime != "image/png" {
		t.Fatalf("transparent thumbnail should keep png: resized=%v mime=%s", alphaResized, alphaMime)
	}
	alphaCfg, _, err := image.DecodeConfig(bytes.NewReader(alphaThumb))
	if err != nil || alphaCfg.Width != 300 || alphaCfg.Height != 300 {
		t.Fatalf("transparent thumb dimensions = %dx%d err=%v", alphaCfg.Width, alphaCfg.Height, err)
	}
}
