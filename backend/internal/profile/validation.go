package profile

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	AvatarLimit = 5 * 1024 * 1024
	ResumeLimit = 10 * 1024 * 1024
	// Avatars are shown at 120 CSS pixels or less, cropped to a square. This
	// keeps detail for larger uses without storing the full original.
	avatarShortSide = 1024
)

var (
	ErrFileTooLarge = errors.New("file too large")
	ErrInvalidFile  = errors.New("invalid file")
)

// PrepareAsset validates actual content, not extensions or client MIME claims.
// Avatars are decoded and re-encoded to strip metadata and trailing payloads.
// PDFs remain downloads; signature validation does not claim malware scanning.
func PrepareAsset(ctx context.Context, kind string, data []byte) (string, []byte, error) {
	limit := AvatarLimit
	if kind == "resume" {
		limit = ResumeLimit
	} else if kind != "avatar" {
		return "", nil, ErrInvalidFile
	}
	if len(data) > limit {
		return "", nil, ErrFileTooLarge
	}
	if len(data) == 0 {
		return "", nil, ErrInvalidFile
	}
	if kind == "resume" {
		if !bytes.HasPrefix(data, []byte("%PDF-")) || !bytes.HasSuffix(bytes.TrimSpace(data), []byte("%%EOF")) {
			return "", nil, ErrInvalidFile
		}
		return "application/pdf", data, nil
	}
	return reencodeImage(ctx, data, AvatarLimit, shrinkAvatar)
}

// A decoded image needs up to 128 MB, whatever the size of its file, so a few
// uploads at once could exhaust a small host. Waiting costs little there, since
// decoding is CPU-bound.
var imageSlot = make(chan struct{}, 1)

// ReencodeImage accepts JPEG, PNG, or WebP content up to 4096 pixels per side,
// and returns a freshly encoded JPEG or PNG without metadata or trailing bytes.
func ReencodeImage(ctx context.Context, data []byte, limit int) (string, []byte, error) {
	return reencodeImage(ctx, data, limit, func(source image.Image) image.Image { return source })
}

// shrinkAvatar at most halves the image per pass, so that bilinear sampling
// skips no pixels. A wider kernel needs over 100 MB of scratch space per photo.
func shrinkAvatar(source image.Image) image.Image {
	for {
		width, height := source.Bounds().Dx(), source.Bounds().Dy()
		short := min(width, height)
		if short <= avatarShortSide {
			return source
		}
		next := max(avatarShortSide, (short+1)/2)
		small := image.NewRGBA(image.Rect(0, 0, width*next/short, height*next/short))
		draw.ApproxBiLinear.Scale(small, small.Bounds(), source, source.Bounds(), draw.Src, nil)
		source = small
	}
}

func reencodeImage(ctx context.Context, data []byte, limit int, transform func(image.Image) image.Image) (string, []byte, error) {
	if len(data) > limit {
		return "", nil, ErrFileTooLarge
	}
	media := http.DetectContentType(data)
	if media != "image/jpeg" && media != "image/png" && media != "image/webp" {
		return "", nil, ErrInvalidFile
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > 4096 || config.Height > 4096 || config.Width*config.Height > 16_000_000 {
		return "", nil, ErrInvalidFile
	}
	select {
	case imageSlot <- struct{}{}:
		defer func() { <-imageSlot }()
	case <-ctx.Done():
		return "", nil, ctx.Err()
	}
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return "", nil, ErrInvalidFile
	}
	decoded = transform(decoded)
	var output bytes.Buffer
	if media == "image/jpeg" {
		err = jpeg.Encode(&output, decoded, &jpeg.Options{Quality: 90})
	} else {
		media = "image/png"
		err = png.Encode(&output, decoded)
	}
	if err != nil {
		return "", nil, ErrInvalidFile
	}
	if output.Len() > limit {
		return "", nil, ErrFileTooLarge
	}
	return media, output.Bytes(), nil
}
