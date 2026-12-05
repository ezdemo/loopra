package service

import (
	"bytes"
	"image"
	"image/jpeg"
	"image/png"

	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	minThumbnailEdge = 64
	maxThumbnailEdge = 1920
)

// ResizeImageThumbnail downscales raster images whose longest edge exceeds maxEdge.
// Animated GIFs, already-small images, and unsupported/malformed inputs return the
// original bytes unchanged with resized=false.
func ResizeImageThumbnail(data []byte, mimeType string, maxEdge int) ([]byte, string, bool) {
	if len(data) == 0 || maxEdge <= 0 || mimeType == "image/gif" {
		return data, mimeType, false
	}
	if maxEdge < minThumbnailEdge {
		maxEdge = minThumbnailEdge
	} else if maxEdge > maxThumbnailEdge {
		maxEdge = maxThumbnailEdge
	}

	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return data, mimeType, false
	}
	if cfg.Width <= maxEdge && cfg.Height <= maxEdge {
		return data, mimeType, false
	}

	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return data, mimeType, false
	}
	bounds := src.Bounds()
	srcW, srcH := bounds.Dx(), bounds.Dy()
	if srcW <= 0 || srcH <= 0 || (srcW <= maxEdge && srcH <= maxEdge) {
		return data, mimeType, false
	}

	var dstW, dstH int
	if srcW >= srcH {
		dstW = maxEdge
		dstH = max(1, (srcH*maxEdge+srcW/2)/srcW)
	} else {
		dstH = maxEdge
		dstW = max(1, (srcW*maxEdge+srcH/2)/srcH)
	}

	dst := image.NewNRGBA(image.Rect(0, 0, dstW, dstH))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, bounds, draw.Over, nil)

	var buf bytes.Buffer
	var outMime string
	if hasTransparency(dst) {
		enc := png.Encoder{CompressionLevel: png.BestSpeed}
		if err := enc.Encode(&buf, dst); err != nil {
			return data, mimeType, false
		}
		outMime = "image/png"
	} else {
		if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 82}); err != nil {
			return data, mimeType, false
		}
		outMime = "image/jpeg"
	}

	return buf.Bytes(), outMime, true
}

func hasTransparency(img *image.NRGBA) bool {
	pix := img.Pix
	for i := 3; i < len(pix); i += 4 {
		if pix[i] < 255 {
			return true
		}
	}
	return false
}
