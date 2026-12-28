package profile

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"testing"
	"time"
)

func TestAvatarContentValidation(t *testing.T) {
	for _, format := range []string{"png", "jpeg", "webp"} {
		t.Run(format, func(t *testing.T) {
			var input bytes.Buffer
			if format == "png" {
				_ = png.Encode(&input, image.NewRGBA(image.Rect(0, 0, 2, 2)))
			}
			if format == "jpeg" {
				_ = jpeg.Encode(&input, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil)
			}
			if format == "webp" {
				data, err := base64.StdEncoding.DecodeString("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA")
				if err != nil {
					t.Fatal(err)
				}
				input.Write(data)
			}
			input.WriteString("untrusted trailing metadata")
			media, data, err := PrepareAsset(t.Context(), "avatar", input.Bytes())
			if err != nil {
				t.Fatal(err)
			}
			if media != "image/png" && media != "image/jpeg" {
				t.Fatalf("media = %s", media)
			}
			if bytes.Contains(data, []byte("untrusted trailing metadata")) {
				t.Fatal("metadata retained")
			}
		})
	}
	for _, input := range [][]byte{nil, []byte("<svg/>"), []byte("GIF89a"), []byte("\x89PNG\r\n\x1a\ncorrupt"), []byte("%PDF-1.4\n%%EOF")} {
		if _, _, err := PrepareAsset(t.Context(), "avatar", input); err == nil {
			t.Fatal("invalid image accepted")
		}
	}
	for _, size := range []struct{ width, height, wantWidth, wantHeight int }{{3000, 1500, 2048, 1024}, {1200, 2400, 1024, 2048}, {1024, 1400, 1024, 1400}, {800, 600, 800, 600}} {
		var input bytes.Buffer
		_ = jpeg.Encode(&input, image.NewRGBA(image.Rect(0, 0, size.width, size.height)), nil)
		_, data, err := PrepareAsset(t.Context(), "avatar", input.Bytes())
		if err != nil {
			t.Fatal(err)
		}
		config, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width != size.wantWidth || config.Height != size.wantHeight {
			t.Fatalf("%dx%d stored as %dx%d: %v", size.width, size.height, config.Width, config.Height, err)
		}
	}
	var oversized bytes.Buffer
	_ = png.Encode(&oversized, image.NewRGBA(image.Rect(0, 0, 4097, 1)))
	if _, _, err := PrepareAsset(t.Context(), "avatar", oversized.Bytes()); err == nil {
		t.Fatal("oversized dimensions accepted")
	}
	if _, _, err := PrepareAsset(t.Context(), "avatar", make([]byte, AvatarLimit+1)); err != ErrFileTooLarge {
		t.Fatal("avatar byte limit ignored")
	}
}

func TestResumeContentValidation(t *testing.T) {
	data := []byte("%PDF-1.4\nfixture\n%%EOF\n")
	media, actual, err := PrepareAsset(t.Context(), "resume", data)
	if err != nil || media != "application/pdf" || !bytes.Equal(actual, data) {
		t.Fatal("PDF rejected or altered")
	}
	for _, input := range [][]byte{nil, []byte("not PDF"), []byte("%PDF-1.4 truncated")} {
		if _, _, err := PrepareAsset(t.Context(), "resume", input); err == nil {
			t.Fatal("invalid resume accepted")
		}
	}
	if _, _, err := PrepareAsset(t.Context(), "resume", make([]byte, ResumeLimit+1)); err != ErrFileTooLarge {
		t.Fatal("resume byte limit ignored")
	}
	if _, _, err := PrepareAsset(t.Context(), "other", data); err != ErrInvalidFile {
		t.Fatal("unknown asset kind accepted")
	}
}

func TestImagesAreReencodedOneAtATime(t *testing.T) {
	var input bytes.Buffer
	_ = png.Encode(&input, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	imageSlot <- struct{}{} // Another upload is being decoded.
	ctx, cancel := context.WithCancel(t.Context())
	result := make(chan error, 1)
	reencode := func(ctx context.Context) {
		_, _, err := PrepareAsset(ctx, "avatar", input.Bytes())
		result <- err
	}
	go reencode(ctx)
	select {
	case err := <-result:
		t.Fatal("did not wait for the other upload", err)
	case <-time.After(50 * time.Millisecond):
	}
	// Only images that must be decoded wait.
	if _, _, err := PrepareAsset(t.Context(), "avatar", []byte("not an image")); err != ErrInvalidFile {
		t.Fatal(err)
	}
	if _, _, err := PrepareAsset(t.Context(), "resume", []byte("%PDF-1.7\n%%EOF")); err != nil {
		t.Fatal(err)
	}
	cancel()
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	go reencode(t.Context())
	<-imageSlot
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	// Every outcome, including a corrupt image, frees the slot.
	corrupt := input.Bytes()[:input.Len()-20]
	if _, _, err := PrepareAsset(t.Context(), "avatar", corrupt); err != ErrInvalidFile {
		t.Fatal(err)
	}
	if len(imageSlot) != 0 {
		t.Fatal("the slot was not released")
	}
}
