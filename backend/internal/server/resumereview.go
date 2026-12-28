package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/resumereview"
)

type resumeReviewStore interface {
	GetOrInit(context.Context, string) (resumereview.Review, error)
	Save(context.Context, string, string, string, resumereview.SaveInput) (resumereview.Review, error)
	RestoreRevision(context.Context, string, string, string, string) (resumereview.Review, error)
	UpdateShare(context.Context, string, string) (resumereview.ShareSettings, error)
	GetByShareToken(context.Context, string) (resumereview.Review, error)
	SaveByShareToken(context.Context, string, string, string, resumereview.SaveInput) (resumereview.Review, error)
	SharedResumePDF(context.Context, string) (string, []byte, error)
	CreateAudio(context.Context, string, string, string, string, string, int, []byte) (resumereview.AudioMeta, error)
	GetAudio(context.Context, string) (resumereview.AudioBlob, error)
}

type multiReviewStore interface {
	GetOrInitReview(context.Context, string, string) (resumereview.Review, error)
	CreateReview(context.Context, string, string, string, string) (resumereview.Review, error)
	DeleteReview(context.Context, string, string, string, bool) error
	SaveReview(context.Context, string, string, string, string, resumereview.SaveInput) (resumereview.Review, error)
	UpdateShareReview(context.Context, string, string, string) (resumereview.ShareSettings, error)
	CreateAudioForReview(context.Context, string, string, string, string, string, string, int, []byte) (resumereview.AudioMeta, error)
}

type archiveReviewStore interface {
	GetArchive(context.Context, string, string, string, bool) (resumereview.ArchiveDetail, error)
	GetArchivePDF(context.Context, string, string, string, bool) ([]byte, error)
}

type resumePDFStore interface {
	ResumePDF(context.Context, string, string, string, bool) ([]byte, error)
}

type reviewRemovalStore interface {
	DeleteArchive(context.Context, string, string, string, bool) error
	ListUnavailableOwnReviews(context.Context, string) ([]resumereview.UnavailableReview, error)
}

type authorizedAudioStore interface {
	GetAudioAuthorized(context.Context, string, string, string, bool) (resumereview.AudioBlob, error)
}

type draftAudioStore interface {
	SaveReviewAudio(context.Context, string, string, string, string, string, string, int, []byte, resumereview.AudioTarget) (resumereview.AudioMeta, error)
}

type forkReviewStore interface {
	ForkReview(context.Context, string, string, string, string) (resumereview.Review, error)
}

type respondReviewStore interface {
	RespondToReview(context.Context, string, string, string, resumereview.RespondInput) (resumereview.Review, error)
}

type sharedCommentStore interface {
	AddSharedComment(context.Context, string, string, string, json.RawMessage) (resumereview.Review, error)
}

type candidateAccessStore interface {
	CheckCandidateAccess(context.Context, string, string, bool) error
}

type chatReviewStore interface {
	ListChatMessages(context.Context, string, string, bool) (resumereview.ChatThread, error)
	CreateChatMessage(context.Context, string, string, string, bool, resumereview.CreateChatMessageInput) (resumereview.ChatMessage, bool, error)
	DeleteChatMessage(context.Context, string, string, string, bool) error
	MarkChatRead(context.Context, string, string, bool) error
}

func enforceCandidateAccess(ctx context.Context, store resumeReviewStore, candidateID, viewerID string, isStaff bool) error {
	if checker, ok := store.(candidateAccessStore); ok {
		return checker.CheckCandidateAccess(ctx, candidateID, viewerID, isStaff)
	}
	return nil
}

func writeResumeReviewError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, resumereview.ErrNotFound):
		writeJSONError(w, http.StatusNotFound, "This resume review was not found.")
	case errors.Is(err, resumereview.ErrForbidden):
		writeJSONError(w, http.StatusForbidden, "You do not have permission to edit this resume review.")
	case errors.Is(err, resumereview.ErrConflict):
		writeJSONError(w, http.StatusConflict, "This resume review was updated elsewhere. Reload the latest version before saving.")
	case errors.Is(err, resumereview.ErrResumeChanged):
		writeJSONError(w, http.StatusConflict, "The resume PDF changed. Copy any unsaved feedback before opening the current resume.")
	case errors.Is(err, resumereview.ErrDailyLimit):
		writeJSONError(w, http.StatusConflict, "You’ve already reviewed this resume version today. Open your existing review to add feedback.")
	case errors.Is(err, resumereview.ErrEmptyReview):
		writeJSONError(w, http.StatusBadRequest, "Add feedback to save a draft. Use Delete review to remove all saved feedback.")
	case errors.Is(err, resumereview.ErrProfileNotShared):
		writeJSONError(w, http.StatusForbidden, "Share your profile and your resume before creating a review link.")
	case errors.Is(err, resumereview.ErrMessageTooLong):
		writeJSONError(w, http.StatusBadRequest, "Chat messages must be 2,000 characters or fewer.")
	case errors.Is(err, resumereview.ErrRateLimited):
		writeJSONError(w, http.StatusTooManyRequests, "You are sending messages too quickly. Wait a moment and try again.")
	case errors.Is(err, resumereview.ErrInvalid):
		writeJSONError(w, http.StatusBadRequest, "Check your resume review payload and try again.")
	case errors.Is(err, resumereview.ErrAudioTooLarge):
		writeJSONError(w, http.StatusRequestEntityTooLarge, "Voice notes must be 5 MB or smaller.")
	case errors.Is(err, resumereview.ErrUnsupportedAudio):
		writeJSONError(w, http.StatusUnsupportedMediaType, "Record voice notes as WebM, MP4, or Ogg audio.")
	default:
		writeJSONError(w, http.StatusServiceUnavailable, "Resume reviews are temporarily unavailable. Try again.")
	}
}

func displayNameFromProfile(record profile.Record) string {
	first := ""
	if record.PreferredName != nil && *record.PreferredName != "" {
		first = *record.PreferredName
	} else if record.FirstName != nil {
		first = *record.FirstName
	}
	last := ""
	if record.LastName != nil {
		last = *record.LastName
	}
	return strings.TrimSpace(strings.TrimSpace(first) + " " + strings.TrimSpace(last))
}

func decodeSaveInput(w http.ResponseWriter, r *http.Request) (resumereview.SaveInput, bool) {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeJSONError(w, http.StatusUnsupportedMediaType, "Send resume review changes as JSON.")
		return resumereview.SaveInput{}, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, resumereview.MaxAnnotationsBytes+4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input resumereview.SaveInput
	if err := decoder.Decode(&input); err != nil {
		writeJSONError(w, http.StatusBadRequest, "Send a valid resume review JSON object.")
		return resumereview.SaveInput{}, false
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		writeJSONError(w, http.StatusBadRequest, "Send one resume review object.")
		return resumereview.SaveInput{}, false
	}
	if (input.ResumeAssetID != nil && !memberIDPattern.MatchString(*input.ResumeAssetID)) ||
		(input.DraftID != "" && !memberIDPattern.MatchString(input.DraftID)) ||
		(input.SourceReviewID != "" && !memberIDPattern.MatchString(input.SourceReviewID)) {
		writeResumeReviewError(w, resumereview.ErrInvalid)
		return resumereview.SaveInput{}, false
	}
	return input, true
}

func optionalEditor(ctx context.Context, r *http.Request, authentication authenticator, profiles profileStore) (string, string) {
	id, name, _ := optionalViewer(ctx, r, authentication, profiles)
	return id, name
}

func optionalViewer(ctx context.Context, r *http.Request, authentication authenticator, profiles profileStore) (string, string, bool) {
	if authentication == nil || profiles == nil || len(r.Header.Values("Authorization")) != 1 {
		return "", "Guest reviewer", false
	}
	identity, loadProfile, err := authenticateProfile(ctx, authentication, profiles, r.Header.Get("Authorization"))
	if err != nil {
		return "", "Guest reviewer", false
	}
	record, err := loadProfile()
	if err != nil || !record.Complete {
		return "", "Guest reviewer", false
	}
	name := displayNameFromProfile(record)
	if name == "" {
		name = "Guest reviewer"
	}
	return identity.ID, name, slices.Contains(record.Roles, "staff")
}

func writeMemberReview(w http.ResponseWriter, review resumereview.Review, viewerID string, viewer profile.Record) {
	if review.CandidateUserID != viewerID && !slices.Contains(viewer.Roles, "staff") {
		review.ShareToken = nil
	}
	review.Viewer = &resumereview.ReviewAuthor{ID: viewerID, Name: displayNameFromProfile(viewer), HasAvatar: viewer.HasAvatar}
	writeJSON(w, review)
}

func registerResumeReviewRoutes(mux *http.ServeMux, authentication authenticator, profiles profileStore, store resumeReviewStore) {
	member := func(timeout time.Duration, next func(http.ResponseWriter, *http.Request, auth.Identity, profile.Record)) http.HandlerFunc {
		return withCompleteProfile(authentication, profiles, timeout, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
			if store == nil {
				writeResumeReviewError(w, auth.ErrUnavailable)
				return
			}
			next(w, r, identity, record)
		})
	}

	mux.HandleFunc("GET /members/{id}/resume-review", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		reviewID := r.URL.Query().Get("reviewId")
		if reviewID != "" && !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		var (
			review resumereview.Review
			err    error
		)
		if multi, ok := store.(multiReviewStore); ok && reviewID != "" {
			review, err = multi.GetOrInitReview(r.Context(), candidateID, reviewID)
		} else {
			review, err = store.GetOrInit(r.Context(), candidateID)
		}
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("GET /members/{id}/resume-review/archives/{archiveId}", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		archiveID := r.PathValue("archiveId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(archiveID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		archStore, ok := store.(archiveReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		detail, err := archStore.GetArchive(r.Context(), candidateID, archiveID, identity.ID, slices.Contains(record.Roles, "staff"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, detail)
	}))

	mux.HandleFunc("DELETE /members/{id}/resume-review/archives/{archiveId}", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID, archiveID := r.PathValue("id"), r.PathValue("archiveId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(archiveID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		removal, ok := store.(reviewRemovalStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		if err := removal.DeleteArchive(r.Context(), candidateID, archiveID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	mux.HandleFunc("GET /resume-reviews/mine/unavailable", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		removal, ok := store.(reviewRemovalStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		reviews, err := removal.ListUnavailableOwnReviews(r.Context(), identity.ID)
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, reviews)
	}))

	mux.HandleFunc("GET /members/{id}/resume-review/pdf/{assetId}", member(10*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID, assetID := r.PathValue("id"), r.PathValue("assetId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(assetID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		pdfStore, ok := store.(resumePDFStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		pdf, err := pdfStore.ResumePDF(r.Context(), candidateID, assetID, identity.ID, slices.Contains(record.Roles, "staff"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(pdf)
	}))

	mux.HandleFunc("GET /members/{id}/resume-review/archives/{archiveId}/pdf", member(10*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		archiveID := r.PathValue("archiveId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(archiveID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		archStore, ok := store.(archiveReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		pdfBytes, err := archStore.GetArchivePDF(r.Context(), candidateID, archiveID, identity.ID, slices.Contains(record.Roles, "staff"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(pdfBytes)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/new", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		multi, ok := store.(multiReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		var input struct {
			Title string `json:"title"`
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, 1024)
			_ = json.NewDecoder(r.Body).Decode(&input)
		}
		review, err := multi.CreateReview(r.Context(), candidateID, identity.ID, displayNameFromProfile(record), strings.TrimSpace(input.Title))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/fork/{reviewId}", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		sourceReviewID := r.PathValue("reviewId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(sourceReviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		forkStore, ok := store.(forkReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		review, err := forkStore.ForkReview(r.Context(), candidateID, sourceReviewID, identity.ID, displayNameFromProfile(record))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/respond", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		reviewID := r.URL.Query().Get("reviewId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		respStore, ok := store.(respondReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send response as JSON.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input resumereview.RespondInput
		if err := decoder.Decode(&input); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Send a valid response JSON object.")
			return
		}
		if err := decoder.Decode(new(any)); err != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one response object.")
			return
		}
		review, err := respStore.RespondToReview(r.Context(), candidateID, reviewID, identity.ID, input)
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("DELETE /members/{id}/resume-review", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		reviewID := r.URL.Query().Get("reviewId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		multi, ok := store.(multiReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		if err := multi.DeleteReview(r.Context(), candidateID, reviewID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	mux.HandleFunc("PUT /members/{id}/resume-review", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		reviewID := r.URL.Query().Get("reviewId")
		if reviewID != "" && !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		input, ok := decodeSaveInput(w, r)
		if !ok {
			return
		}
		var (
			review resumereview.Review
			err    error
		)
		if multi, ok := store.(multiReviewStore); ok && reviewID != "" {
			review, err = multi.SaveReview(r.Context(), candidateID, reviewID, identity.ID, displayNameFromProfile(record), input)
		} else {
			review, err = store.Save(r.Context(), candidateID, identity.ID, displayNameFromProfile(record), input)
		}
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/restore/{revId}", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		revID := r.PathValue("revId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(revID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		review, err := store.RestoreRevision(r.Context(), candidateID, revID, identity.ID, displayNameFromProfile(record))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeMemberReview(w, review, identity.ID, record)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/share", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if candidateID != identity.ID && !slices.Contains(record.Roles, "staff") {
			writeJSONError(w, http.StatusForbidden, "Only the resume owner or staff can change sharing settings.")
			return
		}
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send share settings as JSON.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input struct {
			SharePermission string `json:"sharePermission"`
		}
		if err := decoder.Decode(&input); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Send a valid sharePermission value.")
			return
		}
		if err := decoder.Decode(new(any)); err != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one share settings object.")
			return
		}
		reviewID := r.URL.Query().Get("reviewId")
		if reviewID != "" && !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		var settings resumereview.ShareSettings
		if multi, ok := store.(multiReviewStore); ok && reviewID != "" {
			settings, err = multi.UpdateShareReview(r.Context(), candidateID, reviewID, input.SharePermission)
		} else {
			settings, err = store.UpdateShare(r.Context(), candidateID, input.SharePermission)
		}
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, settings)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/audio", member(15*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		if err := enforceCandidateAccess(r.Context(), store, candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		commentID := r.URL.Query().Get("commentId")
		durationMS := 0
		if rawDuration := r.URL.Query().Get("durationMs"); rawDuration != "" {
			parsed, err := strconv.Atoi(rawDuration)
			if err != nil {
				writeResumeReviewError(w, resumereview.ErrInvalid)
				return
			}
			durationMS = parsed
		}
		r.Body = http.MaxBytesReader(w, r.Body, resumereview.MaxAudioBytes)
		data, err := io.ReadAll(r.Body)
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				writeResumeReviewError(w, resumereview.ErrAudioTooLarge)
			} else {
				writeJSONError(w, http.StatusBadRequest, "The voice note could not be read. Try again.")
			}
			return
		}
		reviewID := r.URL.Query().Get("reviewId")
		if reviewID != "" && !memberIDPattern.MatchString(reviewID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		var meta resumereview.AudioMeta
		if draftStore, ok := store.(draftAudioStore); ok {
			assetID, draftID, audioID := r.URL.Query().Get("assetId"), r.URL.Query().Get("draftId"), r.URL.Query().Get("audioId")
			sourceID := r.URL.Query().Get("sourceReviewId")
			if !memberIDPattern.MatchString(assetID) || (draftID != "" && !memberIDPattern.MatchString(draftID)) ||
				(sourceID != "" && !memberIDPattern.MatchString(sourceID)) ||
				(audioID != "" && !memberIDPattern.MatchString(audioID)) {
				writeResumeReviewError(w, resumereview.ErrInvalid)
				return
			}
			meta, err = draftStore.SaveReviewAudio(r.Context(), candidateID, reviewID, commentID, identity.ID, displayNameFromProfile(record), r.Header.Get("Content-Type"), durationMS, data, resumereview.AudioTarget{ResumeAssetID: &assetID, DraftID: draftID, AudioID: audioID, SourceReviewID: sourceID})
		} else if multi, ok := store.(multiReviewStore); ok && reviewID != "" {
			meta, err = multi.CreateAudioForReview(r.Context(), candidateID, reviewID, commentID, identity.ID, displayNameFromProfile(record), r.Header.Get("Content-Type"), durationMS, data)
		} else {
			meta, err = store.CreateAudio(r.Context(), candidateID, commentID, identity.ID, displayNameFromProfile(record), r.Header.Get("Content-Type"), durationMS, data)
		}
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(meta)
	}))

	mux.HandleFunc("GET /resume-reviews/shared/{token}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if store == nil {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		review, err := store.GetByShareToken(ctx, r.PathValue("token"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, review)
	})

	mux.HandleFunc("PUT /resume-reviews/shared/{token}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		writeResumeReviewError(w, resumereview.ErrForbidden)
	})

	mux.HandleFunc("POST /resume-reviews/shared/{token}/comments", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if store == nil {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		sharedStore, ok := store.(sharedCommentStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send shared comment as JSON.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 32768)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input resumereview.SharedCommentInput
		if err := decoder.Decode(&input); err != nil {
			writeJSONError(w, http.StatusBadRequest, "Send a valid comment JSON object.")
			return
		}
		if err := decoder.Decode(new(any)); err != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one comment object.")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		editorID, editorName := optionalEditor(ctx, r, authentication, profiles)
		review, err := sharedStore.AddSharedComment(ctx, r.PathValue("token"), editorID, editorName, input.Comment)
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, review)
	})

	mux.HandleFunc("GET /resume-reviews/shared/{token}/pdf", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if store == nil {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		mediaType, pdfBytes, err := store.SharedResumePDF(ctx, r.PathValue("token"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", mediaType)
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(pdfBytes)
	})

	mux.HandleFunc("GET /resume-reviews/audio/{audioId}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if store == nil {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		audioID := r.PathValue("audioId")
		if !memberIDPattern.MatchString(audioID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		viewerID, _, isStaff := optionalViewer(ctx, r, authentication, profiles)
		shareToken := r.URL.Query().Get("token")
		var (
			blob resumereview.AudioBlob
			err  error
		)
		if authAudio, ok := store.(authorizedAudioStore); ok {
			blob, err = authAudio.GetAudioAuthorized(ctx, audioID, shareToken, viewerID, isStaff)
		} else {
			if viewerID == "" && shareToken == "" {
				writeResumeReviewError(w, resumereview.ErrForbidden)
				return
			}
			blob, err = store.GetAudio(ctx, audioID)
		}
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", blob.MediaType)
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(blob.Bytes)
	})

	mux.HandleFunc("GET /members/{id}/resume-review/chat", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		chatStore, ok := store.(chatReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		thread, err := chatStore.ListChatMessages(r.Context(), candidateID, identity.ID, slices.Contains(record.Roles, "staff"))
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		writeJSON(w, thread)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/chat", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		chatStore, ok := store.(chatReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send chat messages as JSON.")
			return
		}
		// Intentionally ignore unknown fields such as authorId so the author is
		// always taken strictly from the authenticated session.
		r.Body = http.MaxBytesReader(w, r.Body, 16384)
		decoder := json.NewDecoder(r.Body)
		var input resumereview.CreateChatMessageInput
		if err := decoder.Decode(&input); err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				writeResumeReviewError(w, resumereview.ErrMessageTooLong)
				return
			}
			writeJSONError(w, http.StatusBadRequest, "Send a valid chat message JSON object.")
			return
		}
		if err := decoder.Decode(new(any)); err != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one chat message object.")
			return
		}
		authorName := displayNameFromProfile(record)
		if authorName == "" {
			authorName = "Member"
		}
		msg, created, err := chatStore.CreateChatMessage(r.Context(), candidateID, identity.ID, authorName, slices.Contains(record.Roles, "staff"), input)
		if err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if created {
			w.WriteHeader(http.StatusCreated)
		} else {
			w.WriteHeader(http.StatusOK)
		}
		_ = json.NewEncoder(w).Encode(msg)
	}))

	mux.HandleFunc("POST /members/{id}/resume-review/chat/read", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		if !memberIDPattern.MatchString(candidateID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		chatStore, ok := store.(chatReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		if err := chatStore.MarkChatRead(r.Context(), candidateID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	mux.HandleFunc("DELETE /members/{id}/resume-review/chat/{messageId}", member(5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		candidateID := r.PathValue("id")
		messageID := r.PathValue("messageId")
		if !memberIDPattern.MatchString(candidateID) || !memberIDPattern.MatchString(messageID) {
			writeResumeReviewError(w, resumereview.ErrNotFound)
			return
		}
		chatStore, ok := store.(chatReviewStore)
		if !ok {
			writeResumeReviewError(w, auth.ErrUnavailable)
			return
		}
		if err := chatStore.DeleteChatMessage(r.Context(), candidateID, messageID, identity.ID, slices.Contains(record.Roles, "staff")); err != nil {
			writeResumeReviewError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	for _, path := range []string{
		"/members/{id}/resume-review",
		"/members/{id}/resume-review/chat",
		"/members/{id}/resume-review/chat/read",
		"/members/{id}/resume-review/chat/{messageId}",
		"/members/{id}/resume-review/pdf/{assetId}",
		"/members/{id}/resume-review/new",
		"/members/{id}/resume-review/fork/{reviewId}",
		"/members/{id}/resume-review/respond",
		"/members/{id}/resume-review/archives/{archiveId}",
		"/members/{id}/resume-review/archives/{archiveId}/pdf",
		"/members/{id}/resume-review/restore/{revId}",
		"/members/{id}/resume-review/share",
		"/members/{id}/resume-review/audio",
		"/resume-reviews/mine/unavailable",
		"/resume-reviews/shared/{token}",
		"/resume-reviews/shared/{token}/comments",
		"/resume-reviews/shared/{token}/pdf",
		"/resume-reviews/audio/{audioId}",
	} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	}
}
