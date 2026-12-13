package resumereview

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"mime"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrNotFound         = errors.New("resume review not found")
	ErrForbidden        = errors.New("resume review access denied")
	ErrConflict         = errors.New("resume review version conflict")
	ErrResumeChanged    = errors.New("resume PDF changed")
	ErrDailyLimit       = errors.New("resume review daily limit")
	ErrEmptyReview      = errors.New("resume review has no feedback")
	ErrProfileNotShared = errors.New("resume owner has not enabled sharing")
	ErrInvalid          = errors.New("invalid resume review input")
	ErrAudioTooLarge    = errors.New("voice note exceeds 5 MB limit")
	ErrUnsupportedAudio = errors.New("unsupported audio media type")
)

const (
	MaxAudioBytes       = 5 * 1024 * 1024
	MaxAnnotationsBytes = 1024 * 1024
	MaxSummaryLength    = 250
	MaxCommentIDLength  = 128
	MaxDurationMS       = 600000
)

type ReviewSummary struct {
	ID            string    `json:"id"`
	Title         string    `json:"title"`
	CreatedBy     *string   `json:"createdBy"`
	CreatedByName string    `json:"createdByName"`
	Version       int       `json:"version"`
	CommentCount  int       `json:"commentCount"`
	StrokeCount   int       `json:"strokeCount"`
	UpdatedAt     time.Time `json:"updatedAt"`
	ResumeAssetID *string   `json:"resumeAssetId"`
}

// UpdatedAt is nil until a review row exists, so the zero time never reaches
// clients as a real date. ResumeUpdatedAt is separate because the review changes
// on each comment, and clients need the upload time of the file itself.
type Review struct {
	ID                   string                  `json:"id"`
	CandidateUserID      string                  `json:"candidateUserId"`
	CandidateName        string                  `json:"candidateName"`
	Title                string                  `json:"title"`
	CreatedBy            *string                 `json:"createdBy"`
	CreatedByName        string                  `json:"createdByName"`
	ResumeAssetID        *string                 `json:"resumeAssetId"`
	CurrentResumeAssetID *string                 `json:"currentResumeAssetId"`
	ShareToken           *string                 `json:"shareToken"`
	SharePermission      string                  `json:"sharePermission"`
	Annotations          json.RawMessage         `json:"annotationsJson"`
	Version              int                     `json:"version"`
	UpdatedBy            *string                 `json:"updatedBy"`
	UpdatedAt            *time.Time              `json:"updatedAt"`
	ResumeUpdatedAt      *time.Time              `json:"resumeUpdatedAt"`
	Revisions            []RevisionSummary       `json:"revisions"`
	AudioNotes           []AudioMeta             `json:"audioNotes"`
	Reviews              []ReviewSummary         `json:"reviews"`
	Archives             []ArchiveSummary        `json:"archives"`
	Quotes               []ReviewQuote           `json:"quotes"`
	OmittedQuoteIDs      []string                `json:"omittedQuoteIds"`
	SourceReviewID       string                  `json:"sourceReviewId,omitempty"`
	Authors              map[string]ReviewAuthor `json:"authors,omitempty"`
	Viewer               *ReviewAuthor           `json:"viewer,omitempty"`
}

type ReviewAuthor struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	HasAvatar bool   `json:"hasAvatar"`
}

type ReviewQuote struct {
	SourceReviewID string          `json:"sourceReviewId"`
	AuthorID       *string         `json:"authorId"`
	AuthorName     string          `json:"authorName"`
	Annotations    json.RawMessage `json:"annotationsJson"`
}

type ArchiveSummary struct {
	ID           string    `json:"id"`
	ReviewID     string    `json:"reviewId"`
	Version      int       `json:"version"`
	CommentCount int       `json:"commentCount"`
	StrokeCount  int       `json:"strokeCount"`
	ArchivedAt   time.Time `json:"archivedAt"`
}

type ArchiveDetail struct {
	ID              string          `json:"id"`
	ReviewID        string          `json:"reviewId"`
	CandidateUserID string          `json:"candidateUserId"`
	Version         int             `json:"version"`
	Annotations     json.RawMessage `json:"annotationsJson"`
	ArchivedAt      time.Time       `json:"archivedAt"`
	CreatedBy       *string         `json:"createdBy"`
	CreatedByName   string          `json:"createdByName"`
}

type UnavailableReview struct {
	ID          string    `json:"id"`
	CandidateID string    `json:"candidateId"`
	Archived    bool      `json:"archived"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type RevisionSummary struct {
	ID         string    `json:"id"`
	Version    int       `json:"version"`
	EditorName string    `json:"editorName"`
	Summary    string    `json:"summary"`
	CreatedAt  time.Time `json:"createdAt"`
}

type AudioMeta struct {
	ID         string    `json:"id"`
	CommentID  string    `json:"commentId"`
	AuthorName string    `json:"authorName"`
	MediaType  string    `json:"mediaType"`
	DurationMS int       `json:"durationMs"`
	CreatedAt  time.Time `json:"createdAt"`
	ReviewID   string    `json:"reviewId,omitempty"`
	Quoted     bool      `json:"quoted,omitempty"`
}

type AudioBlob struct {
	AudioMeta
	Bytes []byte `json:"-"`
}

type AudioTarget struct {
	ResumeAssetID  *string
	DraftID        string
	AudioID        string
	SourceReviewID string
}

type ShareSettings struct {
	ShareToken      *string `json:"shareToken"`
	SharePermission string  `json:"sharePermission"`
}

type SaveInput struct {
	Annotations     json.RawMessage `json:"annotationsJson"`
	Summary         string          `json:"summary"`
	ExpectedVersion *int            `json:"expectedVersion,omitempty"`
	ResumeAssetID   *string         `json:"resumeAssetId,omitempty"`
	DraftID         string          `json:"draftId,omitempty"`
	SourceReviewID  string          `json:"sourceReviewId,omitempty"`
	OmittedQuoteIDs []string        `json:"omittedQuoteIds,omitempty"`
}

// HasFeedback excludes review metadata, empty text and non-renderable markup.
func HasFeedback(annotations json.RawMessage) bool {
	var state struct {
		Comments []struct {
			ID      string
			Body    string
			Rewrite struct{ Suggested string }
		}
		Strokes []struct {
			ID     string
			Points []json.RawMessage
			Start  map[string]float64
			End    map[string]float64
		}
	}
	if err := json.Unmarshal(annotations, &state); err != nil {
		return false
	}
	for _, comment := range state.Comments {
		if comment.ID != "" && (strings.TrimSpace(comment.Body) != "" || strings.TrimSpace(comment.Rewrite.Suggested) != "") {
			return true
		}
	}
	for _, stroke := range state.Strokes {
		if stroke.ID != "" && (len(stroke.Points) > 1 || (len(stroke.Start) > 0 && len(stroke.End) > 0)) {
			return true
		}
	}
	return false
}

type RespondInput struct {
	CommentID       string  `json:"commentId"`
	RewriteDecision *string `json:"rewriteDecision,omitempty"`
	Resolved        *bool   `json:"resolved,omitempty"`
}

type SharedCommentInput struct {
	Comment json.RawMessage `json:"comment"`
}

// ValidateRespondInput checks commentId and optional rewriteDecision/resolved fields.
func ValidateRespondInput(input RespondInput) (string, error) {
	cid := strings.TrimSpace(input.CommentID)
	if cid == "" || !utf8.ValidString(cid) || utf8.RuneCountInString(cid) > MaxCommentIDLength {
		return "", ErrInvalid
	}
	if input.RewriteDecision == nil && input.Resolved == nil {
		return "", ErrInvalid
	}
	if input.RewriteDecision != nil {
		switch *input.RewriteDecision {
		case "accepted", "rejected", "pending":
		default:
			return "", ErrInvalid
		}
	}
	return cid, nil
}

// ValidateSaveInput ensures annotationsJson is a valid JSON object within size limits
// and normalizes the optional revision summary.
func ValidateSaveInput(input SaveInput) (json.RawMessage, string, error) {
	trimmed := bytes.TrimSpace(input.Annotations)
	if len(trimmed) == 0 || len(trimmed) > MaxAnnotationsBytes || trimmed[0] != '{' || !json.Valid(trimmed) {
		return nil, "", ErrInvalid
	}
	summary := strings.TrimSpace(input.Summary)
	if !utf8.ValidString(summary) || utf8.RuneCountInString(summary) > MaxSummaryLength {
		return nil, "", ErrInvalid
	}
	return json.RawMessage(trimmed), summary, nil
}

// ValidateSharePermission verifies that permission is one of none, view, or comment.
func ValidateSharePermission(permission string) error {
	switch permission {
	case "none", "view", "comment":
		return nil
	default:
		return ErrInvalid
	}
}

// NormalizeAudioMediaType strips parameters (like ;codecs=opus) and validates
// that the base type is audio/webm, audio/mp4, or audio/ogg.
func NormalizeAudioMediaType(raw string) (string, error) {
	media, _, err := mime.ParseMediaType(raw)
	if err != nil {
		return "", ErrUnsupportedAudio
	}
	switch media {
	case "audio/webm", "audio/mp4", "audio/ogg":
		return media, nil
	default:
		return "", ErrUnsupportedAudio
	}
}

// ValidateAudio checks voice note metadata and payload size bounds.
func ValidateAudio(commentID, rawMediaType string, durationMS int, data []byte) (string, string, error) {
	cid := strings.TrimSpace(commentID)
	if cid == "" || !utf8.ValidString(cid) || utf8.RuneCountInString(cid) > MaxCommentIDLength {
		return "", "", ErrInvalid
	}
	media, err := NormalizeAudioMediaType(rawMediaType)
	if err != nil {
		return "", "", err
	}
	if len(data) == 0 {
		return "", "", ErrInvalid
	}
	if len(data) > MaxAudioBytes {
		return "", "", ErrAudioTooLarge
	}
	if durationMS < 0 || durationMS > MaxDurationMS {
		return "", "", ErrInvalid
	}
	return cid, media, nil
}

// GenerateShareToken returns a 32-character URL-safe cryptographic token.
func GenerateShareToken() (string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
