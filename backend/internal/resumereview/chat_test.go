package resumereview

import (
	"errors"
	"strings"
	"testing"
)

func TestValidateChatMessageInput(t *testing.T) {
	t.Run("accepts trimmed plain text and optional comment link", func(t *testing.T) {
		cid := "cmt_123"
		rid := "11111111-1111-4111-8111-111111111111"
		got, err := ValidateChatMessageInput(CreateChatMessageInput{
			Body:            "  Is one page right for a sophomore?  ",
			ClientMessageID: "22222222-2222-4222-8222-222222222222",
			CommentID:       &cid,
			CommentReviewID: &rid,
			CommentExcerpt:  "  Add the outcome to the first project bullet.  ",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Body != "Is one page right for a sophomore?" {
			t.Fatalf("unexpected body: %q", got.Body)
		}
		if got.CommentID == nil || *got.CommentID != "cmt_123" {
			t.Fatalf("unexpected commentId: %v", got.CommentID)
		}
		if got.CommentReviewID == nil || *got.CommentReviewID != rid {
			t.Fatalf("unexpected commentReviewId: %v", got.CommentReviewID)
		}
		if got.CommentExcerpt != "Add the outcome to the first project bullet." {
			t.Fatalf("unexpected excerpt: %q", got.CommentExcerpt)
		}
	})

	t.Run("rejects empty or whitespace-only body", func(t *testing.T) {
		_, err := ValidateChatMessageInput(CreateChatMessageInput{Body: "   \n\t  "})
		if !errors.Is(err, ErrInvalid) {
			t.Fatalf("expected ErrInvalid, got %v", err)
		}
	})

	t.Run("rejects body exceeding max length", func(t *testing.T) {
		tooLong := strings.Repeat("a", MaxChatMessageLength+1)
		_, err := ValidateChatMessageInput(CreateChatMessageInput{Body: tooLong})
		if !errors.Is(err, ErrMessageTooLong) {
			t.Fatalf("expected ErrMessageTooLong, got %v", err)
		}
	})

	t.Run("accepts exact max length in UTF-8 runes", func(t *testing.T) {
		exact := strings.Repeat("é", MaxChatMessageLength)
		got, err := ValidateChatMessageInput(CreateChatMessageInput{Body: exact})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Body != exact {
			t.Fatalf("body was modified unexpectedly")
		}
	})

	t.Run("rejects invalid clientMessageId", func(t *testing.T) {
		_, err := ValidateChatMessageInput(CreateChatMessageInput{
			Body:            "Hello",
			ClientMessageID: "not-a-uuid",
		})
		if !errors.Is(err, ErrInvalid) {
			t.Fatalf("expected ErrInvalid, got %v", err)
		}
	})

	t.Run("clears excerpt and review id when commentId is absent", func(t *testing.T) {
		rid := "11111111-1111-4111-8111-111111111111"
		got, err := ValidateChatMessageInput(CreateChatMessageInput{
			Body:            "General question",
			CommentReviewID: &rid,
			CommentExcerpt:  "Should be cleared",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.CommentReviewID != nil || got.CommentExcerpt != "" {
			t.Fatalf("expected comment metadata cleared when commentId is nil")
		}
	})
}

func TestFormatUnreadChatEmail(t *testing.T) {
	subjectOne, bodyOne := FormatUnreadChatEmail(1, "https://pittcsc.org/")
	if !strings.Contains(subjectOne, "1 unread resume review message") {
		t.Fatalf("unexpected singular subject: %q", subjectOne)
	}
	if !strings.Contains(bodyOne, "https://pittcsc.org/dashboard/resume-reviews") {
		t.Fatalf("expected dashboard link in body: %q", bodyOne)
	}

	subjectMany, bodyMany := FormatUnreadChatEmail(3, "http://localhost:8000")
	if !strings.Contains(subjectMany, "3 unread resume review messages") {
		t.Fatalf("unexpected plural subject: %q", subjectMany)
	}
	if !strings.Contains(bodyMany, "3 unread chat messages") {
		t.Fatalf("expected plural count in body: %q", bodyMany)
	}
}

func TestValidateChatMessageInputRejectsNUL(t *testing.T) {
	nul := "a\x00b"
	for name, input := range map[string]CreateChatMessageInput{
		"body":    {Body: nul},
		"comment": {Body: "ok", CommentID: &nul, CommentExcerpt: "ok"},
		"excerpt": {Body: "ok", CommentExcerpt: nul},
	} {
		if _, err := ValidateChatMessageInput(input); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%s with NUL was accepted: %v", name, err)
		}
	}
}
