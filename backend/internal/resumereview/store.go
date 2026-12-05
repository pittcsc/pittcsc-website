package resumereview

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type Store struct {
	DB *pgxpool.Pool
}

func (s Store) GetOrInit(ctx context.Context, candidateID string) (Review, error) {
	return s.GetOrInitReview(ctx, candidateID, "")
}

func (s Store) GetOrInitReview(ctx context.Context, candidateID, reviewID string) (Review, error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	review, err := s.getOrInitReviewTx(ctx, tx, candidateID, reviewID)
	if err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

func (s Store) CreateReview(ctx context.Context, candidateID, creatorID, creatorName, title string) (Review, error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	var candidateName string
	var resumeAssetID *string
	err = tx.QueryRow(ctx, `select `+profile.DisplayNameSQL+`, p.resume_asset_id::text
		from csc.profiles p
		join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id = $1::uuid
		  and p.account_status = 'active'
		  and u.deleted_at is null`, candidateID).
		Scan(&candidateName, &resumeAssetID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}

	if title == "" {
		if creatorName != "" {
			title = fmt.Sprintf("Review by %s", creatorName)
		} else {
			title = "New Review"
		}
	}

	var review Review
	review.CandidateName = candidateName
	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `insert into csc.resume_reviews
		(candidate_user_id, resume_asset_id, title, created_by, created_by_name)
		values ($1::uuid, $2::uuid, $3, nullif($4, '')::uuid, $5)
		returning id::text, candidate_user_id::text, title, created_by_name,
		  resume_asset_id::text, share_token, share_permission,
		  annotations_json, version, updated_by::text, updated_at`,
		candidateID, resumeAssetID, title, creatorID, creatorName).
		Scan(&review.ID, &review.CandidateUserID, &review.Title, &review.CreatedByName,
			&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
			&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if err != nil {
		return Review{}, err
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := loadDetailsTx(ctx, tx, &review, false); err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

func (s Store) DeleteReview(ctx context.Context, candidateID, reviewID, actorID string, isStaff bool) (Review, error) {
	if reviewID == "" {
		return Review{}, ErrInvalid
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	var total int
	err = tx.QueryRow(ctx, `select count(*) from csc.resume_reviews where candidate_user_id = $1::uuid`, candidateID).Scan(&total)
	if err != nil {
		return Review{}, err
	}
	if total <= 1 {
		return Review{}, ErrInvalid
	}

	var createdBy *string
	err = tx.QueryRow(ctx, `select created_by::text from csc.resume_reviews where id = $1::uuid and candidate_user_id = $2::uuid`, reviewID, candidateID).Scan(&createdBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if !isStaff && (createdBy == nil || *createdBy != actorID) {
		return Review{}, ErrForbidden
	}

	if _, err := tx.Exec(ctx, `delete from csc.resume_reviews where id = $1::uuid and candidate_user_id = $2::uuid`, reviewID, candidateID); err != nil {
		return Review{}, err
	}

	nextReview, err := s.getOrInitReviewTx(ctx, tx, candidateID, "")
	if err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return nextReview, nil
}

func (s Store) getOrInitReviewTx(ctx context.Context, tx pgx.Tx, candidateID, reviewID string) (Review, error) {
	var candidateName string
	var resumeAssetID *string
	err := tx.QueryRow(ctx, `select `+profile.DisplayNameSQL+`, p.resume_asset_id::text
		from csc.profiles p
		join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id = $1::uuid
		  and p.account_status = 'active'
		  and u.deleted_at is null`, candidateID).
		Scan(&candidateName, &resumeAssetID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}

	var review Review
	review.CandidateName = candidateName
	var rawAnnotations []byte

	if reviewID != "" {
		err = tx.QueryRow(ctx, `update csc.resume_reviews
			set resume_asset_id = $3::uuid
			where id = $1::uuid and candidate_user_id = $2::uuid
			returning id::text, candidate_user_id::text, title, created_by_name,
			  resume_asset_id::text, share_token, share_permission,
			  annotations_json, version, updated_by::text, updated_at`,
			reviewID, candidateID, resumeAssetID).
			Scan(&review.ID, &review.CandidateUserID, &review.Title, &review.CreatedByName,
				&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
				&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return Review{}, ErrNotFound
		}
		if err != nil {
			return Review{}, err
		}
	} else {
		err = tx.QueryRow(ctx, `select id::text, candidate_user_id::text, title, created_by_name,
			  resume_asset_id::text, share_token, share_permission,
			  annotations_json, version, updated_by::text, updated_at
			from csc.resume_reviews
			where candidate_user_id = $1::uuid
			order by updated_at desc, created_at desc
			limit 1`, candidateID).
			Scan(&review.ID, &review.CandidateUserID, &review.Title, &review.CreatedByName,
				&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
				&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, `insert into csc.resume_reviews
				(candidate_user_id, resume_asset_id, title)
				values ($1::uuid, $2::uuid, 'Shared Review')
				returning id::text, candidate_user_id::text, title, created_by_name,
				  resume_asset_id::text, share_token, share_permission,
				  annotations_json, version, updated_by::text, updated_at`,
				candidateID, resumeAssetID).
				Scan(&review.ID, &review.CandidateUserID, &review.Title, &review.CreatedByName,
					&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
					&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
		}
		if err != nil {
			return Review{}, err
		}
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := loadDetailsTx(ctx, tx, &review, false); err != nil {
		return Review{}, err
	}
	return review, nil
}

func loadDetailsTx(ctx context.Context, tx pgx.Tx, review *Review, forShared bool) error {
	review.Revisions = []RevisionSummary{}
	rows, err := tx.Query(ctx, `select id::text, version, editor_name, summary, created_at
		from csc.resume_review_revisions
		where review_id = $1::uuid
		order by version desc
		limit 50`, review.ID)
	if err != nil {
		return err
	}
	for rows.Next() {
		var rev RevisionSummary
		if err := rows.Scan(&rev.ID, &rev.Version, &rev.EditorName, &rev.Summary, &rev.CreatedAt); err != nil {
			rows.Close()
			return err
		}
		review.Revisions = append(review.Revisions, rev)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	review.AudioNotes = []AudioMeta{}
	audioRows, err := tx.Query(ctx, `select id::text, comment_id, author_name, media_type, duration_ms, created_at
		from csc.resume_review_audio
		where review_id = $1::uuid
		order by created_at asc`, review.ID)
	if err != nil {
		return err
	}
	defer audioRows.Close()
	for audioRows.Next() {
		var note AudioMeta
		if err := audioRows.Scan(&note.ID, &note.CommentID, &note.AuthorName, &note.MediaType, &note.DurationMS, &note.CreatedAt); err != nil {
			return err
		}
		review.AudioNotes = append(review.AudioNotes, note)
	}
	if err := audioRows.Err(); err != nil {
		return err
	}

	review.Reviews = []ReviewSummary{}
	review.Archives = []ArchiveSummary{}
	if forShared {
		return nil
	}
	revListRows, err := tx.Query(ctx, `select id::text, title, created_by_name, version,
		  coalesce(jsonb_array_length(annotations_json -> 'comments'), 0),
		  coalesce(jsonb_array_length(annotations_json -> 'strokes'), 0),
		  updated_at
		from csc.resume_reviews
		where candidate_user_id = $1::uuid
		order by created_at asc`, review.CandidateUserID)
	if err != nil {
		return err
	}
	defer revListRows.Close()
	for revListRows.Next() {
		var item ReviewSummary
		if err := revListRows.Scan(&item.ID, &item.Title, &item.CreatedByName, &item.Version,
			&item.CommentCount, &item.StrokeCount, &item.UpdatedAt); err != nil {
			return err
		}
		review.Reviews = append(review.Reviews, item)
	}
	if err := revListRows.Err(); err != nil {
		return err
	}

	archRows, err := tx.Query(ctx, `select id::text, review_id::text, version,
		  coalesce(jsonb_array_length(annotations_json -> 'comments'), 0),
		  coalesce(jsonb_array_length(annotations_json -> 'strokes'), 0),
		  archived_at
		from csc.resume_review_archives
		where candidate_user_id = $1::uuid
		order by archived_at desc
		limit 25`, review.CandidateUserID)
	if err != nil {
		return err
	}
	defer archRows.Close()
	for archRows.Next() {
		var arch ArchiveSummary
		if err := archRows.Scan(&arch.ID, &arch.ReviewID, &arch.Version,
			&arch.CommentCount, &arch.StrokeCount, &arch.ArchivedAt); err != nil {
			return err
		}
		review.Archives = append(review.Archives, arch)
	}
	return archRows.Err()
}

func (s Store) Save(ctx context.Context, candidateID, editorID, editorName string, input SaveInput) (Review, error) {
	return s.SaveReview(ctx, candidateID, "", editorID, editorName, input)
}

func (s Store) SaveReview(ctx context.Context, candidateID, reviewID, editorID, editorName string, input SaveInput) (Review, error) {
	annotations, summary, err := ValidateSaveInput(input)
	if err != nil {
		return Review{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	review, err := s.getOrInitReviewTx(ctx, tx, candidateID, reviewID)
	if err != nil {
		return Review{}, err
	}

	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = nullif($3, '')::uuid,
		    updated_at = now()
		where id = $1::uuid
		returning annotations_json, version, updated_by::text, updated_at`,
		review.ID, []byte(annotations), editorID).
		Scan(&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if err != nil {
		return Review{}, err
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := insertAndPruneRevisionTx(ctx, tx, review.ID, review.Version, editorID, editorName, summary, []byte(annotations)); err != nil {
		return Review{}, err
	}

	if err := loadDetailsTx(ctx, tx, &review, false); err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

func (s Store) RestoreRevision(ctx context.Context, candidateID, revisionID, editorID, editorName string) (Review, error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	var reviewID string
	var restoredVersion int
	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `select r.id::text, rev.version, rev.annotations_json
		from csc.resume_reviews r
		join csc.resume_review_revisions rev on rev.review_id = r.id
		where r.candidate_user_id = $1::uuid and rev.id = $2::uuid`,
		candidateID, revisionID).
		Scan(&reviewID, &restoredVersion, &rawAnnotations)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}

	var newVersion int
	err = tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = nullif($3, '')::uuid,
		    updated_at = now()
		where id = $1::uuid
		returning version`,
		reviewID, rawAnnotations, editorID).Scan(&newVersion)
	if err != nil {
		return Review{}, err
	}

	summary := fmt.Sprintf("Restored v%d", restoredVersion)
	if err := insertAndPruneRevisionTx(ctx, tx, reviewID, newVersion, editorID, editorName, summary, rawAnnotations); err != nil {
		return Review{}, err
	}

	review, err := s.getOrInitReviewTx(ctx, tx, candidateID, reviewID)
	if err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

func (s Store) UpdateShare(ctx context.Context, candidateID, permission string) (ShareSettings, error) {
	return s.UpdateShareReview(ctx, candidateID, "", permission)
}

func (s Store) UpdateShareReview(ctx context.Context, candidateID, reviewID, permission string) (ShareSettings, error) {
	if err := ValidateSharePermission(permission); err != nil {
		return ShareSettings{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return ShareSettings{}, err
	}
	defer tx.Rollback(ctx)

	review, err := s.getOrInitReviewTx(ctx, tx, candidateID, reviewID)
	if err != nil {
		return ShareSettings{}, err
	}

	token := review.ShareToken
	if permission != "none" && (token == nil || *token == "") {
		generated, err := GenerateShareToken()
		if err != nil {
			return ShareSettings{}, err
		}
		token = &generated
	}

	var out ShareSettings
	err = tx.QueryRow(ctx, `update csc.resume_reviews
		set share_permission = $2,
		    share_token = $3,
		    updated_at = now()
		where id = $1::uuid
		returning share_token, share_permission`,
		review.ID, permission, token).
		Scan(&out.ShareToken, &out.SharePermission)
	if err != nil {
		return ShareSettings{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ShareSettings{}, err
	}
	return out, nil
}

func (s Store) GetByShareToken(ctx context.Context, token string) (Review, error) {
	if token == "" {
		return Review{}, ErrNotFound
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	var review Review
	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `select r.id::text, r.candidate_user_id::text, `+profile.DisplayNameSQL+`,
		  r.resume_asset_id::text, r.share_token, r.share_permission,
		  r.annotations_json, r.version, r.updated_by::text, r.updated_at
		from csc.resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		join auth.users u on u.id = p.auth_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and p.account_status = 'active'
		  and u.deleted_at is null`, token).
		Scan(&review.ID, &review.CandidateUserID, &review.CandidateName,
			&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
			&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := loadDetailsTx(ctx, tx, &review, false); err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

const maxRevisionsPerReview = 50

func insertAndPruneRevisionTx(ctx context.Context, tx pgx.Tx, reviewID string, version int, editorID, editorName, summary string, annotations []byte) error {
	_, err := tx.Exec(ctx, `insert into csc.resume_review_revisions
		(review_id, version, editor_user_id, editor_name, summary, annotations_json)
		values ($1::uuid, $2, nullif($3, '')::uuid, $4, $5, $6::jsonb)`,
		reviewID, version, editorID, editorName, summary, annotations)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `delete from csc.resume_review_revisions
		where review_id = $1::uuid
		  and id not in (
			select id from csc.resume_review_revisions
			where review_id = $1::uuid
			order by version desc
			limit $2
		  )`, reviewID, maxRevisionsPerReview)
	return err
}

func (s Store) SaveByShareToken(ctx context.Context, token, editorID, editorName string, input SaveInput) (Review, error) {
	if token == "" {
		return Review{}, ErrNotFound
	}
	var reviewID, candidateID, permission string
	err := s.DB.QueryRow(ctx, `select r.id::text, r.candidate_user_id::text, r.share_permission
		from csc.resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and p.account_status = 'active'`, token).
		Scan(&reviewID, &candidateID, &permission)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if permission != "comment" {
		return Review{}, ErrForbidden
	}
	return s.SaveReview(ctx, candidateID, reviewID, editorID, editorName, input)
}

func (s Store) SharedResumePDF(ctx context.Context, token string) (string, []byte, error) {
	if token == "" {
		return "", nil, ErrNotFound
	}
	var mediaType string
	var bytes []byte
	err := s.DB.QueryRow(ctx, `select a.media_type, a.bytes
		from csc.resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		join csc.profile_assets a on a.id = p.resume_asset_id and a.auth_user_id = p.auth_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and p.account_status = 'active'`, token).
		Scan(&mediaType, &bytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, ErrNotFound
	}
	return mediaType, bytes, err
}

func (s Store) CreateAudio(ctx context.Context, candidateID, commentID, authorID, authorName, rawMediaType string, durationMS int, data []byte) (AudioMeta, error) {
	return s.CreateAudioForReview(ctx, candidateID, "", commentID, authorID, authorName, rawMediaType, durationMS, data)
}

func (s Store) CreateAudioForReview(ctx context.Context, candidateID, reviewID, commentID, authorID, authorName, rawMediaType string, durationMS int, data []byte) (AudioMeta, error) {
	cid, media, err := ValidateAudio(commentID, rawMediaType, durationMS, data)
	if err != nil {
		return AudioMeta{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return AudioMeta{}, err
	}
	defer tx.Rollback(ctx)

	review, err := s.getOrInitReviewTx(ctx, tx, candidateID, reviewID)
	if err != nil {
		return AudioMeta{}, err
	}

	var meta AudioMeta
	err = tx.QueryRow(ctx, `insert into csc.resume_review_audio
		(review_id, comment_id, author_user_id, author_name, media_type, bytes, duration_ms)
		values ($1::uuid, $2, nullif($3, '')::uuid, $4, $5, $6, $7)
		returning id::text, comment_id, author_name, media_type, duration_ms, created_at`,
		review.ID, cid, authorID, authorName, media, data, durationMS).
		Scan(&meta.ID, &meta.CommentID, &meta.AuthorName, &meta.MediaType, &meta.DurationMS, &meta.CreatedAt)
	if err != nil {
		return AudioMeta{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AudioMeta{}, err
	}
	return meta, nil
}

func (s Store) GetAudioAuthorized(ctx context.Context, audioID, shareToken string, authenticated bool) (AudioBlob, error) {
	if !authenticated {
		if shareToken == "" {
			return AudioBlob{}, ErrForbidden
		}
		var allowed bool
		err := s.DB.QueryRow(ctx, `select exists(
			select 1
			from csc.resume_review_audio a
			join csc.resume_reviews r on r.id = a.review_id
			join csc.profiles p on p.auth_user_id = r.candidate_user_id
			where a.id = $1::uuid
			  and r.share_token = $2
			  and r.share_permission in ('view', 'comment')
			  and p.account_status = 'active'
		)`, audioID, shareToken).Scan(&allowed)
		if err != nil {
			return AudioBlob{}, err
		}
		if !allowed {
			return AudioBlob{}, ErrForbidden
		}
	}
	return s.GetAudio(ctx, audioID)
}

func (s Store) GetAudio(ctx context.Context, audioID string) (AudioBlob, error) {
	var blob AudioBlob
	err := s.DB.QueryRow(ctx, `select id::text, comment_id, author_name, media_type, duration_ms, created_at, bytes
		from csc.resume_review_audio
		where id = $1::uuid`, audioID).
		Scan(&blob.ID, &blob.CommentID, &blob.AuthorName, &blob.MediaType, &blob.DurationMS, &blob.CreatedAt, &blob.Bytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return AudioBlob{}, ErrNotFound
	}
	return blob, err
}

func (s Store) GetArchive(ctx context.Context, candidateID, archiveID string) (ArchiveDetail, error) {
	var out ArchiveDetail
	var rawAnnotations []byte
	err := s.DB.QueryRow(ctx, `select id::text, review_id::text, candidate_user_id::text, version, annotations_json, archived_at
		from csc.resume_review_archives
		where id = $1::uuid and candidate_user_id = $2::uuid`, archiveID, candidateID).
		Scan(&out.ID, &out.ReviewID, &out.CandidateUserID, &out.Version, &rawAnnotations, &out.ArchivedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ArchiveDetail{}, ErrNotFound
	}
	if err != nil {
		return ArchiveDetail{}, err
	}
	out.Annotations = json.RawMessage(rawAnnotations)
	return out, nil
}

func (s Store) GetArchivePDF(ctx context.Context, candidateID, archiveID string) ([]byte, error) {
	var pdfBytes []byte
	err := s.DB.QueryRow(ctx, `select resume_bytes
		from csc.resume_review_archives
		where id = $1::uuid and candidate_user_id = $2::uuid`, archiveID, candidateID).
		Scan(&pdfBytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return pdfBytes, err
}
