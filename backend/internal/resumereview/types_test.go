package resumereview

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestHasFeedback(t *testing.T) {
	for _, tc := range []struct {
		name string
		json string
		want bool
	}{
		{"empty draft", `{}`, false},
		{"whitespace and title", `{"title":"Feedback","comments":[{"id":"a","body":" \t "}]}`, false},
		{"bookmark only", `{"comments":[{"id":"a","anchor":{"exact":"Example"}}]}`, false},
		{"empty drawing", `{"strokes":[{"id":"s","points":[]}]}`, false},
		{"comment", `{"comments":[{"id":"a","body":"Clarify the outcome"}]}`, true},
		{"rewrite", `{"comments":[{"id":"a","rewrite":{"suggested":"Led a team of six"}}]}`, true},
		{"highlight", `{"strokes":[{"id":"s","tool":"highlighter","points":[{"x":0.1},{"x":0.2}]}]}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := HasFeedback(json.RawMessage(tc.json)); got != tc.want {
				t.Fatalf("HasFeedback = %t, want %t", got, tc.want)
			}
		})
	}
}

func TestIncludesQuotedItems(t *testing.T) {
	quotes := []ReviewQuote{{Annotations: json.RawMessage(`{"comments":[{"id":"quoted","body":"Existing comment"}]}`)}}
	changed := json.RawMessage(`{"comments":[{"id":"quoted","body":"Rewritten quote"}]}`)
	original := json.RawMessage(`{"comments":[{"id":"original","body":"New comment"}]}`)
	if found, err := includesQuotedItems(changed, quotes); err != nil || !found {
		t.Fatalf("editing a quote should be rejected: found=%t, err=%v", found, err)
	}
	if found, err := includesQuotedItems(original, quotes); err != nil || found {
		t.Fatalf("original feedback should be allowed: found=%t, err=%v", found, err)
	}
}

func TestStampCommentAuthors(t *testing.T) {
	previous := json.RawMessage(`{"comments":[{"id":"guest","authorId":"shared","authorName":"Guest reviewer"}]}`)
	input := json.RawMessage(`{"comments":[
		{"id":"guest","body":"Existing comment","authorId":"pretend"},
		{"id":"new","body":"New comment","authorName":"Another member"}
	]}`)
	stamped, err := stampCommentAuthors(input, previous, "review-author", "Ada Reviewer")
	if err != nil {
		t.Fatal(err)
	}
	items, err := quoteItems(stamped)
	if err != nil {
		t.Fatal(err)
	}
	comments := items["comments"]
	if comments[0]["authorId"] != "shared" || comments[1]["authorId"] != "review-author" ||
		comments[1]["authorName"] != "Ada Reviewer" {
		t.Fatalf("unexpected attribution: %s", stamped)
	}
}

func TestValidateSaveInput(t *testing.T) {
	validJSON := json.RawMessage(` {"comments":[],"strokes":[]} `)
	cleaned, summary, err := ValidateSaveInput(SaveInput{
		Annotations: validJSON,
		Summary:     "  Added metric suggestions  ",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if string(cleaned) != `{"comments":[],"strokes":[]}` {
		t.Fatalf("unexpected cleaned json: %s", cleaned)
	}
	if summary != "Added metric suggestions" {
		t.Fatalf("unexpected summary: %q", summary)
	}

	for _, bad := range []SaveInput{
		{Annotations: json.RawMessage(`[]`)},
		{Annotations: json.RawMessage(`not json`)},
		{Annotations: json.RawMessage(``)},
		{Annotations: json.RawMessage(`{"a":"` + strings.Repeat("x", MaxAnnotationsBytes) + `"}`)},
		{Annotations: json.RawMessage(`{}`), Summary: strings.Repeat("s", MaxSummaryLength+1)},
	} {
		if _, _, err := ValidateSaveInput(bad); !errors.Is(err, ErrInvalid) {
			t.Fatalf("expected ErrInvalid for %+v, got %v", bad, err)
		}
	}
}

func TestValidateSharePermission(t *testing.T) {
	for _, perm := range []string{"none", "view", "comment"} {
		if err := ValidateSharePermission(perm); err != nil {
			t.Fatalf("expected %q valid, got %v", perm, err)
		}
	}
	for _, perm := range []string{"", "edit", "admin"} {
		if err := ValidateSharePermission(perm); !errors.Is(err, ErrInvalid) {
			t.Fatalf("expected ErrInvalid for %q, got %v", perm, err)
		}
	}
}

func TestValidateAudio(t *testing.T) {
	cid, media, err := ValidateAudio("  c-123 ", "audio/webm; codecs=opus", 4200, []byte("webm-data"))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cid != "c-123" || media != "audio/webm" {
		t.Fatalf("unexpected normalized values: %q %q", cid, media)
	}

	if _, _, err := ValidateAudio("", "audio/webm", 100, []byte("data")); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for empty commentId, got %v", err)
	}
	if _, _, err := ValidateAudio("c-1", "audio/mpeg", 100, []byte("data")); !errors.Is(err, ErrUnsupportedAudio) {
		t.Fatalf("expected ErrUnsupportedAudio, got %v", err)
	}
	if _, _, err := ValidateAudio("c-1", "audio/mp4", 100, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for empty bytes, got %v", err)
	}
	if _, _, err := ValidateAudio("c-1", "audio/ogg", 100, make([]byte, MaxAudioBytes+1)); !errors.Is(err, ErrAudioTooLarge) {
		t.Fatalf("expected ErrAudioTooLarge, got %v", err)
	}
	if _, _, err := ValidateAudio("c-1", "audio/webm", MaxDurationMS+1, []byte("data")); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for excessive duration, got %v", err)
	}
}

func TestGenerateShareToken(t *testing.T) {
	t1, err := GenerateShareToken()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	t2, err := GenerateShareToken()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(t1) != 32 || t1 == t2 {
		t.Fatalf("unexpected tokens: %q %q", t1, t2)
	}
}

func TestReviewWithoutTimestampsSerializesNull(t *testing.T) {
	raw, err := json.Marshal(Review{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	for _, field := range []string{"updatedAt", "resumeUpdatedAt"} {
		value, present := decoded[field]
		if !present || value != nil {
			t.Fatalf("%s = %v, want null so clients do not render the zero time", field, value)
		}
	}
}
