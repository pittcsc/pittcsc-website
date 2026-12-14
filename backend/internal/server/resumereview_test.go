package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/resumereview"
)

const (
	fixtureRevisionID = "22222222-2222-4222-8222-222222222222"
	fixtureAudioID    = "33333333-3333-4333-8333-333333333333"
	fixtureArchiveID  = "44444444-4444-4444-8444-444444444444"
)

type resumeDirectoryStub struct {
	directoryStub
	resumeAsset profile.Asset
	resumeErr   error
	viewerID    string
	resumeReads int
}

func (s *resumeDirectoryStub) MemberResume(_ context.Context, targetID, viewerID string, staff bool) (profile.Asset, error) {
	s.targetID = targetID
	s.viewerID = viewerID
	s.staff = staff
	s.resumeReads++
	if s.resumeErr != nil {
		return profile.Asset{}, s.resumeErr
	}
	return s.resumeAsset, nil
}

type resumeReviewStub struct {
	review         resumereview.Review
	audio          map[string]resumereview.AudioBlob
	pdfBytes       []byte
	err            error
	detailsPrivate bool
	saves          int
	restores       int
	shareCalls     int
	audioCalls     int
	lastSummary    string
}

func newResumeReviewStub() *resumeReviewStub {
	token := "tok_1234567890abcdef1234567890ab"
	creator := "verified-owner"
	seededAt := time.Unix(1700000000, 0).UTC()
	return &resumeReviewStub{
		review: resumereview.Review{
			ID:              "44444444-4444-4444-8444-444444444444",
			CandidateUserID: fixtureMemberID,
			CandidateName:   "Ada Lovelace",
			CreatedBy:       &creator,
			CreatedByName:   "Verified Owner",
			ShareToken:      &token,
			SharePermission: "view",
			Annotations:     json.RawMessage(`{"comments":[]}`),
			Version:         1,
			UpdatedAt:       &seededAt,
			Revisions:       []resumereview.RevisionSummary{},
			AudioNotes:      []resumereview.AudioMeta{},
		},
		audio:    map[string]resumereview.AudioBlob{},
		pdfBytes: []byte("%PDF-1.4\nfixture\n%%EOF"),
	}
}

func (s *resumeReviewStub) CheckCandidateAccess(_ context.Context, candidateID, viewerID string, isStaff bool) error {
	if s.detailsPrivate && viewerID != candidateID && !isStaff {
		return resumereview.ErrForbidden
	}
	return nil
}

func (s *resumeReviewStub) GetOrInit(_ context.Context, candidateID string) (resumereview.Review, error) {
	if s.err != nil {
		return resumereview.Review{}, s.err
	}
	s.review.CandidateUserID = candidateID
	return s.review, nil
}

func (s *resumeReviewStub) Save(_ context.Context, candidateID, editorID, editorName string, input resumereview.SaveInput) (resumereview.Review, error) {
	if s.err != nil {
		return resumereview.Review{}, s.err
	}
	if s.review.CreatedBy == nil || *s.review.CreatedBy != editorID {
		return resumereview.Review{}, resumereview.ErrForbidden
	}
	if input.ExpectedVersion != nil && *input.ExpectedVersion != s.review.Version {
		return resumereview.Review{}, resumereview.ErrConflict
	}
	cleaned, summary, err := resumereview.ValidateSaveInput(input)
	if err != nil {
		return resumereview.Review{}, err
	}
	s.saves++
	s.lastSummary = summary
	s.review.CandidateUserID = candidateID
	s.review.Annotations = cleaned
	s.review.Version++
	s.review.UpdatedBy = &editorID
	s.review.Revisions = append([]resumereview.RevisionSummary{{
		ID:         fixtureRevisionID,
		Version:    s.review.Version,
		EditorName: editorName,
		Summary:    summary,
		CreatedAt:  time.Now().UTC(),
	}}, s.review.Revisions...)
	return s.review, nil
}

func (s *resumeReviewStub) RestoreRevision(_ context.Context, candidateID, revID, editorID, editorName string) (resumereview.Review, error) {
	if s.err != nil {
		return resumereview.Review{}, s.err
	}
	if s.review.CreatedBy == nil || *s.review.CreatedBy != editorID {
		return resumereview.Review{}, resumereview.ErrForbidden
	}
	if revID != fixtureRevisionID {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	s.restores++
	s.review.CandidateUserID = candidateID
	s.review.Version++
	s.review.UpdatedBy = &editorID
	s.review.Revisions = append([]resumereview.RevisionSummary{{
		ID:         fixtureRevisionID,
		Version:    s.review.Version,
		EditorName: editorName,
		Summary:    "Restored v1",
		CreatedAt:  time.Now().UTC(),
	}}, s.review.Revisions...)
	return s.review, nil
}

func (s *resumeReviewStub) UpdateShare(_ context.Context, _ string, permission string) (resumereview.ShareSettings, error) {
	if s.err != nil {
		return resumereview.ShareSettings{}, s.err
	}
	if err := resumereview.ValidateSharePermission(permission); err != nil {
		return resumereview.ShareSettings{}, err
	}
	s.shareCalls++
	s.review.SharePermission = permission
	return resumereview.ShareSettings{
		ShareToken:      s.review.ShareToken,
		SharePermission: permission,
	}, nil
}

func (s *resumeReviewStub) GetByShareToken(_ context.Context, token string) (resumereview.Review, error) {
	if s.err != nil {
		return resumereview.Review{}, s.err
	}
	if s.review.ShareToken == nil || *s.review.ShareToken != token || s.review.SharePermission == "none" {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	return s.review, nil
}

func (s *resumeReviewStub) SaveByShareToken(ctx context.Context, token, editorID, editorName string, input resumereview.SaveInput) (resumereview.Review, error) {
	if s.review.ShareToken == nil || *s.review.ShareToken != token || s.review.SharePermission == "none" {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	if s.review.SharePermission != "comment" {
		return resumereview.Review{}, resumereview.ErrForbidden
	}
	return s.Save(ctx, s.review.CandidateUserID, editorID, editorName, input)
}

func (s *resumeReviewStub) SharedResumePDF(_ context.Context, token string) (string, []byte, error) {
	if s.review.ShareToken == nil || *s.review.ShareToken != token || s.review.SharePermission == "none" {
		return "", nil, resumereview.ErrNotFound
	}
	return "application/pdf", s.pdfBytes, nil
}

func (s *resumeReviewStub) CreateAudio(_ context.Context, _ string, commentID, _ string, authorName, rawMediaType string, durationMS int, data []byte) (resumereview.AudioMeta, error) {
	cid, media, err := resumereview.ValidateAudio(commentID, rawMediaType, durationMS, data)
	if err != nil {
		return resumereview.AudioMeta{}, err
	}
	s.audioCalls++
	meta := resumereview.AudioMeta{
		ID:         fixtureAudioID,
		CommentID:  cid,
		AuthorName: authorName,
		MediaType:  media,
		DurationMS: durationMS,
		CreatedAt:  time.Now().UTC(),
	}
	s.audio[fixtureAudioID] = resumereview.AudioBlob{AudioMeta: meta, Bytes: data}
	s.review.AudioNotes = append(s.review.AudioNotes, meta)
	return meta, nil
}

func (s *resumeReviewStub) GetAudio(_ context.Context, audioID string) (resumereview.AudioBlob, error) {
	blob, ok := s.audio[audioID]
	if !ok {
		return resumereview.AudioBlob{}, resumereview.ErrNotFound
	}
	return blob, nil
}

func reviewRequest(profiles profileStore, reviews resumeReviewStore, method, path string, body []byte, contentType, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewReader(body))
	if contentType != "" {
		r.Header.Set("Content-Type", contentType)
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	newHandler(nil, "http://localhost:8000", verifiedAuth(), profiles, nil, nil, nil, reviews).ServeHTTP(w, r)
	return w
}

func TestMemberResumeRoute(t *testing.T) {
	store := &resumeDirectoryStub{
		resumeAsset: profile.Asset{MediaType: "application/pdf", Bytes: []byte("%PDF-1.4\nok\n%%EOF")},
	}
	if w := reviewRequest(store, nil, http.MethodGet, "/members/"+fixtureMemberID+"/resume", nil, "", ""); w.Code != 401 || store.resumeReads != 0 {
		t.Fatalf("unauthenticated resume fetch allowed: %d", w.Code)
	}
	store.incomplete = true
	if w := reviewRequest(store, nil, http.MethodGet, "/members/"+fixtureMemberID+"/resume", nil, "", "valid"); w.Code != 403 || store.resumeReads != 0 {
		t.Fatalf("incomplete profile resume fetch allowed: %d", w.Code)
	}
	store.incomplete = false
	if w := reviewRequest(store, nil, http.MethodGet, "/members/bad-id/resume", nil, "", "valid"); w.Code != 404 || store.resumeReads != 0 {
		t.Fatalf("invalid id reached store: %d", w.Code)
	}
	w := reviewRequest(store, nil, http.MethodGet, "/members/"+fixtureMemberID+"/resume", nil, "", "valid")
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/pdf" || w.Header().Get("Cache-Control") != "no-store" || store.viewerID != "verified-owner" {
		t.Fatalf("member resume fetch failed: %d headers=%v", w.Code, w.Header())
	}
}

func TestResumeReviewLifecycle(t *testing.T) {
	profiles := &profilesStub{}
	reviews := newResumeReviewStub()

	// Unauthenticated GET fails
	if w := reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review", nil, "", ""); w.Code != 401 {
		t.Fatalf("expected 401, got %d", w.Code)
	}

	// Authenticated GET initializes review
	w := reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review", nil, "", "valid")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"candidateName":"Ada Lovelace"`) {
		t.Fatalf("GET resume-review failed: %d %s", w.Code, w.Body.String())
	}

	// PUT auto-save updates version & appends revision
	saveBody := []byte(`{"annotationsJson":{"comments":[{"id":"c1","text":"Quantify impact"}]},"summary":"Added metric"}`)
	w = reviewRequest(profiles, reviews, http.MethodPut, "/members/"+fixtureMemberID+"/resume-review", saveBody, "application/json", "valid")
	if w.Code != 200 || reviews.saves != 1 || !strings.Contains(w.Body.String(), `"version":2`) {
		t.Fatalf("PUT resume-review failed: %d %s", w.Code, w.Body.String())
	}

	// Unknown JSON field rejected
	w = reviewRequest(profiles, reviews, http.MethodPut, "/members/"+fixtureMemberID+"/resume-review", []byte(`{"annotationsJson":{},"extra":1}`), "application/json", "valid")
	if w.Code != 400 {
		t.Fatalf("expected 400 for unknown field, got %d", w.Code)
	}

	// Restore revision
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/restore/"+fixtureRevisionID, nil, "", "valid")
	if w.Code != 200 || reviews.restores != 1 || !strings.Contains(w.Body.String(), `"version":3`) {
		t.Fatalf("restore failed: %d %s", w.Code, w.Body.String())
	}
}

func TestResumeReviewHistoryPreflight(t *testing.T) {
	handler := newHandler(nil, "http://localhost:8000", verifiedAuth(), &profilesStub{}, nil, nil, nil, newResumeReviewStub())
	for _, path := range []string{
		"/members/" + fixtureMemberID + "/resume-review/pdf/" + fixtureArchiveID,
		"/resume-reviews/mine/unavailable",
	} {
		r := httptest.NewRequest(http.MethodOptions, path, nil)
		r.Header.Set("Origin", "http://localhost:8000")
		r.Header.Set("Access-Control-Request-Method", http.MethodGet)
		r.Header.Set("Access-Control-Request-Headers", "authorization")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != http.StatusNoContent || w.Header().Get("Access-Control-Allow-Origin") != "http://localhost:8000" {
			t.Fatalf("review history preflight failed: %s: %d", path, w.Code)
		}
	}
}

func TestResumeReviewSharingAndAudio(t *testing.T) {
	profiles := &profilesStub{}
	reviews := newResumeReviewStub()
	token := *reviews.review.ShareToken

	// Non-owner non-staff cannot change share settings
	w := reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/share", []byte(`{"sharePermission":"comment"}`), "application/json", "valid")
	if w.Code != 403 || reviews.shareCalls != 0 {
		t.Fatalf("non-owner share change allowed: %d", w.Code)
	}

	// Staff can change share settings
	profiles.roles = []string{"member", "staff"}
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/share", []byte(`{"sharePermission":"view"}`), "application/json", "valid")
	if w.Code != 200 || reviews.shareCalls != 1 {
		t.Fatalf("staff share change failed: %d %s", w.Code, w.Body.String())
	}

	// Shared GET works without auth
	w = reviewRequest(profiles, reviews, http.MethodGet, "/resume-reviews/shared/"+token, nil, "", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"sharePermission":"view"`) {
		t.Fatalf("shared GET failed: %d %s", w.Code, w.Body.String())
	}

	// Shared PDF works without auth
	w = reviewRequest(profiles, reviews, http.MethodGet, "/resume-reviews/shared/"+token+"/pdf", nil, "", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/pdf" {
		t.Fatalf("shared PDF failed: %d", w.Code)
	}

	// Shared PUT full-replacement is always rejected (403)
	w = reviewRequest(profiles, reviews, http.MethodPut, "/resume-reviews/shared/"+token, []byte(`{"annotationsJson":{"comments":[]},"summary":"Edit"}`), "application/json", "")
	if w.Code != 403 {
		t.Fatalf("expected 403 on shared PUT, got %d", w.Code)
	}

	// Shared comment POST rejected when permission is 'view'
	w = reviewRequest(profiles, reviews, http.MethodPost, "/resume-reviews/shared/"+token+"/comments", []byte(`{"comment":{"body":"Great bullet"}}`), "application/json", "")
	if w.Code != 403 {
		t.Fatalf("expected 403 on view-only shared comment POST, got %d", w.Code)
	}

	// Upgrade to 'comment' and verify shared comment POST succeeds
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/share", []byte(`{"sharePermission":"comment"}`), "application/json", "valid")
	if w.Code != 200 {
		t.Fatalf("upgrade to comment failed: %d", w.Code)
	}
	w = reviewRequest(profiles, reviews, http.MethodPost, "/resume-reviews/shared/"+token+"/comments", []byte(`{"comment":{"body":"Great bullet"}}`), "application/json", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"Great bullet"`) {
		t.Fatalf("comment-mode shared POST failed: %d %s", w.Code, w.Body.String())
	}

	// Audio upload & stream
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/audio?commentId=c1&durationMs=3200", []byte("webm-audio"), "audio/webm;codecs=opus", "valid")
	if w.Code != 201 || reviews.audioCalls != 1 {
		t.Fatalf("audio upload failed: %d %s", w.Code, w.Body.String())
	}
	// Unauthenticated audio request without share token is denied
	w = reviewRequest(profiles, reviews, http.MethodGet, "/resume-reviews/audio/"+fixtureAudioID, nil, "", "")
	if w.Code != 403 {
		t.Fatalf("expected 403 for unauthenticated audio without token, got %d", w.Code)
	}
	// Shared token grants audio playback
	w = reviewRequest(profiles, reviews, http.MethodGet, "/resume-reviews/audio/"+fixtureAudioID+"?token="+token, nil, "", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "audio/webm" || w.Body.String() != "webm-audio" {
		t.Fatalf("audio stream with share token failed: %d %s", w.Code, w.Body.String())
	}
	// Authenticated owner/creator grants audio playback
	w = reviewRequest(profiles, reviews, http.MethodGet, "/resume-reviews/audio/"+fixtureAudioID, nil, "", "valid")
	if w.Code != 200 || w.Body.String() != "webm-audio" {
		t.Fatalf("authenticated audio stream failed: %d %s", w.Code, w.Body.String())
	}
	// Stale expectedVersion save returns 409 Conflict
	w = reviewRequest(profiles, reviews, http.MethodPut, "/members/"+fixtureMemberID+"/resume-review", []byte(`{"annotationsJson":{"comments":[]},"summary":"Stale","expectedVersion":99}`), "application/json", "valid")
	if w.Code != 409 {
		t.Fatalf("expected 409 for stale expectedVersion save, got %d %s", w.Code, w.Body.String())
	}

	// Reject unsupported audio type and oversized audio
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/audio?commentId=c1", []byte("mp3"), "audio/mpeg", "valid")
	if w.Code != 415 {
		t.Fatalf("expected 415 for audio/mpeg, got %d", w.Code)
	}
	w = reviewRequest(profiles, reviews, http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/audio?commentId=c1", make([]byte, resumereview.MaxAudioBytes+1), "audio/webm", "valid")
	if w.Code != 413 {
		t.Fatalf("expected 413 for >5MB audio, got %d", w.Code)
	}
}

func (s *resumeReviewStub) GetAudioAuthorized(_ context.Context, audioID, shareToken, viewerID string, isStaff bool) (resumereview.AudioBlob, error) {
	if shareToken != "" {
		if s.review.ShareToken == nil || shareToken != *s.review.ShareToken || s.review.SharePermission == "none" {
			return resumereview.AudioBlob{}, resumereview.ErrForbidden
		}
	} else {
		isCreator := s.review.CreatedBy != nil && *s.review.CreatedBy == viewerID
		isOwner := s.review.CandidateUserID == viewerID
		isShared := s.review.SharePermission != "none"
		if viewerID == "" || (!isOwner && !isCreator && !isStaff && !isShared) {
			return resumereview.AudioBlob{}, resumereview.ErrForbidden
		}
	}
	blob, ok := s.audio[audioID]
	if !ok {
		return resumereview.AudioBlob{}, resumereview.ErrNotFound
	}
	return blob, nil
}

func (s *resumeReviewStub) GetArchive(_ context.Context, candidateID, archiveID, viewerID string, isStaff bool) (resumereview.ArchiveDetail, error) {
	if viewerID != candidateID && !isStaff && s.review.SharePermission == "none" {
		return resumereview.ArchiveDetail{}, resumereview.ErrForbidden
	}
	if candidateID != s.review.CandidateUserID || archiveID != fixtureArchiveID {
		return resumereview.ArchiveDetail{}, resumereview.ErrNotFound
	}
	return resumereview.ArchiveDetail{
		ID:              fixtureArchiveID,
		ReviewID:        s.review.ID,
		CandidateUserID: candidateID,
		Version:         2,
		Annotations:     json.RawMessage(`{"comments":[{"id":"old1","body":"Quantify latency"}]}`),
		ArchivedAt:      time.Now().UTC(),
	}, nil
}

func (s *resumeReviewStub) GetArchivePDF(_ context.Context, candidateID, archiveID, viewerID string, isStaff bool) ([]byte, error) {
	if viewerID != candidateID && !isStaff && s.review.SharePermission == "none" {
		return nil, resumereview.ErrForbidden
	}
	if candidateID != s.review.CandidateUserID || archiveID != fixtureArchiveID {
		return nil, resumereview.ErrNotFound
	}
	return s.pdfBytes, nil
}

func TestResumeReviewArchives(t *testing.T) {
	profiles := &profilesStub{}
	reviews := newResumeReviewStub()

	// Unauthenticated request rejected
	w := reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/"+fixtureArchiveID, nil, "", "")
	if w.Code != 401 {
		t.Fatalf("expected 401 for unauthenticated archive GET, got %d", w.Code)
	}

	// Invalid archive ID returns 404
	w = reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/not-a-uuid", nil, "", "valid")
	if w.Code != 404 {
		t.Fatalf("expected 404 for invalid archive ID, got %d", w.Code)
	}

	// Valid archive detail
	w = reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/"+fixtureArchiveID, nil, "", "valid")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"Quantify latency"`) {
		t.Fatalf("archive detail failed: %d %s", w.Code, w.Body.String())
	}

	// Valid archive PDF
	w = reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/"+fixtureArchiveID+"/pdf", nil, "", "valid")
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/pdf" {
		t.Fatalf("archive PDF failed: %d %s", w.Code, w.Header().Get("Content-Type"))
	}

	// OPTIONS preflight on archive routes
	for _, p := range []string{
		"/members/" + fixtureMemberID + "/resume-review/archives/" + fixtureArchiveID,
		"/members/" + fixtureMemberID + "/resume-review/archives/" + fixtureArchiveID + "/pdf",
	} {
		w = reviewRequest(profiles, reviews, http.MethodOptions, p, nil, "", "")
		if w.Code != http.StatusNoContent {
			t.Fatalf("expected 204 for OPTIONS %s, got %d", p, w.Code)
		}
	}

	// Private candidate archives deny unrelated signed-in viewers
	reviews.review.SharePermission = "none"
	w = reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/"+fixtureArchiveID, nil, "", "valid")
	if w.Code != 403 {
		t.Fatalf("expected 403 for private archive detail, got %d", w.Code)
	}
	w = reviewRequest(profiles, reviews, http.MethodGet, "/members/"+fixtureMemberID+"/resume-review/archives/"+fixtureArchiveID+"/pdf", nil, "", "valid")
	if w.Code != 403 {
		t.Fatalf("expected 403 for private archive PDF, got %d", w.Code)
	}
}

func (s *resumeReviewStub) ForkReview(_ context.Context, candidateID, sourceReviewID, creatorID, creatorName string) (resumereview.Review, error) {
	if sourceReviewID != s.review.ID {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	forked := s.review
	forked.ID = ""
	forked.SourceReviewID = sourceReviewID
	forked.CandidateUserID = candidateID
	forked.CreatedBy = &creatorID
	forked.CreatedByName = creatorName
	forked.ShareToken = nil
	forked.SharePermission = "none"
	forked.Version = 0
	return forked, nil
}

func (s *resumeReviewStub) RespondToReview(_ context.Context, candidateID, reviewID, actorID string, input resumereview.RespondInput) (resumereview.Review, error) {
	if actorID != candidateID {
		return resumereview.Review{}, resumereview.ErrForbidden
	}
	if reviewID != s.review.ID {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	if _, err := resumereview.ValidateRespondInput(input); err != nil {
		return resumereview.Review{}, err
	}
	return s.review, nil
}

func (s *resumeReviewStub) AddSharedComment(_ context.Context, token, _, _ string, commentRaw json.RawMessage) (resumereview.Review, error) {
	if s.review.ShareToken == nil || *s.review.ShareToken != token || s.review.SharePermission == "none" {
		return resumereview.Review{}, resumereview.ErrNotFound
	}
	if s.review.SharePermission != "comment" {
		return resumereview.Review{}, resumereview.ErrForbidden
	}
	s.review.Annotations = json.RawMessage(`{"comments":[{"id":"c_shared","body":"Great bullet"}]}`)
	return s.review, nil
}

func TestResumeReviewOwnershipAndFork(t *testing.T) {
	profiles := &profilesStub{}
	reviews := newResumeReviewStub()

	otherAuth := authenticateFunc(func(context.Context, string) (auth.Identity, error) {
		return auth.Identity{ID: "other-member", Email: "other@pitt.edu"}, nil
	})
	doAsOther := func(method, path string, body []byte, ct string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewReader(body))
		if ct != "" {
			r.Header.Set("Content-Type", ct)
		}
		r.Header.Set("Authorization", "Bearer valid")
		w := httptest.NewRecorder()
		newHandler(nil, "http://localhost:8000", otherAuth, profiles, nil, nil, nil, reviews).ServeHTTP(w, r)
		return w
	}

	// Another authenticated user cannot overwrite, restore, or respond to someone else's review
	w := doAsOther(http.MethodPut, "/members/"+fixtureMemberID+"/resume-review", []byte(`{"annotationsJson":{"comments":[]},"summary":"Tamper"}`), "application/json")
	if w.Code != 403 {
		t.Fatalf("expected 403 for unauthorized PUT, got %d", w.Code)
	}
	w = doAsOther(http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/restore/"+fixtureRevisionID, nil, "")
	if w.Code != 403 {
		t.Fatalf("expected 403 for unauthorized restore, got %d", w.Code)
	}
	w = doAsOther(http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/respond?reviewId="+reviews.review.ID, []byte(`{"commentId":"c1","rewriteDecision":"accepted"}`), "application/json")
	if w.Code != 403 {
		t.Fatalf("expected 403 for non-candidate respond, got %d", w.Code)
	}

	// Another authenticated user CAN fork ("continue from this review")
	w = doAsOther(http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/fork/"+reviews.review.ID, nil, "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"createdBy":"other-member"`) ||
		!strings.Contains(w.Body.String(), `"id":""`) {
		t.Fatalf("fork failed: %d %s", w.Code, w.Body.String())
	}

	// Resume owner (candidate) CAN accept/reject/resolve via /respond
	candidateAuth := authenticateFunc(func(context.Context, string) (auth.Identity, error) {
		return auth.Identity{ID: fixtureMemberID, Email: "ada@pitt.edu"}, nil
	})
	r := httptest.NewRequest(http.MethodPost, "/members/"+fixtureMemberID+"/resume-review/respond?reviewId="+reviews.review.ID, bytes.NewReader([]byte(`{"commentId":"c1","rewriteDecision":"accepted","resolved":true}`)))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer valid")
	w = httptest.NewRecorder()
	newHandler(nil, "http://localhost:8000", candidateAuth, profiles, nil, nil, nil, reviews).ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatalf("candidate respond failed: %d %s", w.Code, w.Body.String())
	}

	// OPTIONS preflight for new routes
	for _, p := range []string{
		"/members/" + fixtureMemberID + "/resume-review/fork/" + reviews.review.ID,
		"/members/" + fixtureMemberID + "/resume-review/respond",
		"/resume-reviews/shared/tok_123/comments",
	} {
		w = reviewRequest(profiles, reviews, http.MethodOptions, p, nil, "", "")
		if w.Code != http.StatusNoContent {
			t.Fatalf("expected 204 for OPTIONS %s, got %d", p, w.Code)
		}
	}

	// Private candidate blocks unrelated members from GET, new, fork, and save
	reviews.detailsPrivate = true
	for _, tc := range []struct {
		method string
		path   string
		body   []byte
	}{
		{http.MethodGet, "/members/" + fixtureMemberID + "/resume-review", nil},
		{http.MethodPost, "/members/" + fixtureMemberID + "/resume-review/new", []byte(`{"title":"x"}`)},
		{http.MethodPost, "/members/" + fixtureMemberID + "/resume-review/fork/" + reviews.review.ID, nil},
		{http.MethodPut, "/members/" + fixtureMemberID + "/resume-review", []byte(`{"annotationsJson":{"comments":[]},"summary":"Edit"}`)},
	} {
		w = reviewRequest(profiles, reviews, tc.method, tc.path, tc.body, "application/json", "valid")
		if w.Code != 403 {
			t.Fatalf("expected 403 for private candidate %s %s, got %d", tc.method, tc.path, w.Code)
		}
	}
}
