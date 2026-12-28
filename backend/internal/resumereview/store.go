package resumereview

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type Store struct {
	DB *pgxpool.Pool
}

// database is a pool for plain reads or a transaction for reads that must see
// its own writes and locks.
type database interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	SendBatch(context.Context, *pgx.Batch) pgx.BatchResults
}

// queueRows collects every row of a batched query into items.
func queueRows[T any](batch *pgx.Batch, items *[]T, scan func(pgx.Rows, *T) error, query string, args ...any) {
	batch.Queue(query, args...).Query(func(rows pgx.Rows) error {
		*items = []T{}
		for rows.Next() {
			var item T
			if err := scan(rows, &item); err != nil {
				return err
			}
			*items = append(*items, item)
		}
		return rows.Err()
	})
}

func lockCandidateResume(ctx context.Context, tx pgx.Tx, candidateID string) (*string, error) {
	var current *string
	err := tx.QueryRow(ctx, `select resume_asset_id::text from csc.profiles
		where auth_user_id = $1::uuid and account_status = 'active' for update`, candidateID).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return current, err
}

func isCurrentResume(current, selected *string) bool {
	return current != nil && selected != nil && *current == *selected
}

func lockCandidateForFeedback(ctx context.Context, tx pgx.Tx, candidateID, actorID string) (*string, error) {
	current, err := lockCandidateResume(ctx, tx, candidateID)
	if err != nil {
		return nil, err
	}
	var allowed bool
	err = tx.QueryRow(ctx, `select `+profile.ResumeOpenSQL+` or p.auth_user_id = $2::uuid or exists (
		  select 1 from csc.user_roles where auth_user_id = $2::uuid and role = 'staff')
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id = $1::uuid and u.deleted_at is null and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`, candidateID, actorID).Scan(&allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err == nil && !allowed {
		return nil, ErrForbidden
	}
	return current, err
}

func (s Store) GetOrInit(ctx context.Context, candidateID string) (Review, error) {
	return s.GetOrInitReview(ctx, candidateID, "")
}

func (s Store) GetOrInitReview(ctx context.Context, candidateID, reviewID string) (Review, error) {
	return loadReview(ctx, s.DB, candidateID, reviewID)
}

func (s Store) CreateReview(ctx context.Context, candidateID, creatorID, creatorName, title string) (Review, error) {
	review, err := s.GetOrInit(ctx, candidateID)
	if err != nil {
		return Review{}, err
	}
	if review.CurrentResumeAssetID == nil {
		return Review{}, ErrNotFound
	}
	return Review{
		CandidateUserID: candidateID, CandidateName: review.CandidateName, CreatedBy: &creatorID,
		CreatedByName: creatorName, Title: title, ResumeAssetID: review.CurrentResumeAssetID,
		CurrentResumeAssetID: review.CurrentResumeAssetID, ResumeUpdatedAt: review.ResumeUpdatedAt,
		SharePermission: "none", Annotations: json.RawMessage(`{}`),
		Reviews: review.Reviews, Archives: review.Archives,
	}, nil
}

func insertReviewTx(ctx context.Context, tx pgx.Tx, candidateID, creatorID, creatorName, draftID string, resumeID *string) (string, error) {
	title := "New Review"
	if creatorName != "" {
		title = fmt.Sprintf("Review by %s", creatorName)
	}
	var reviewID string
	err := tx.QueryRow(ctx, `insert into csc.resume_reviews
		(id, candidate_user_id, resume_asset_id, title, created_by, created_by_name, review_day)
		values (coalesce(nullif($1, '')::uuid, gen_random_uuid()), $2::uuid, $3::uuid, $4,
		  $5::uuid, $6, (statement_timestamp() at time zone 'America/New_York')::date)
		on conflict do nothing returning id::text`,
		draftID, candidateID, resumeID, title, creatorID, creatorName).Scan(&reviewID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrDailyLimit
	}
	return reviewID, err
}

func (s Store) ForkReview(ctx context.Context, candidateID, sourceReviewID, creatorID, creatorName string) (Review, error) {
	if sourceReviewID == "" || creatorID == "" {
		return Review{}, ErrInvalid
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	source, err := loadReview(ctx, tx, candidateID, sourceReviewID)
	if err != nil {
		return Review{}, err
	}
	if source.CreatedBy != nil && *source.CreatedBy == creatorID {
		return Review{}, ErrForbidden
	}
	if !isCurrentResume(source.CurrentResumeAssetID, source.ResumeAssetID) {
		return Review{}, ErrResumeChanged
	}
	source.Quotes = append(source.Quotes, ReviewQuote{
		SourceReviewID: source.ID, AuthorID: source.CreatedBy,
		AuthorName: source.CreatedByName, Annotations: source.Annotations,
	})
	for i := range source.AudioNotes {
		source.AudioNotes[i].Quoted = true
	}
	return Review{
		CandidateUserID: candidateID, CandidateName: source.CandidateName, CreatedBy: &creatorID,
		CreatedByName: creatorName, ResumeAssetID: source.ResumeAssetID, CurrentResumeAssetID: source.CurrentResumeAssetID,
		ResumeUpdatedAt: source.ResumeUpdatedAt, SharePermission: "none", Annotations: json.RawMessage(`{}`),
		AudioNotes: source.AudioNotes, Quotes: source.Quotes, SourceReviewID: source.ID,
		OmittedQuoteIDs: source.OmittedQuoteIDs, Reviews: source.Reviews, Archives: source.Archives, Authors: source.Authors,
	}, nil
}

func insertQuotesTx(ctx context.Context, tx pgx.Tx, reviewID, sourceID string) error {
	if sourceID == "" {
		return nil
	}
	// A source may be deleted while the builder is drafting. In that case there
	// is nothing left to quote, but the builder's original feedback can still save.
	_, err := tx.Exec(ctx, `with source as (
		select s.* from csc.resume_reviews s
		join csc.resume_reviews target on target.id = $1::uuid
		where s.id = $2::uuid and s.candidate_user_id = target.candidate_user_id
		  and s.resume_asset_id = target.resume_asset_id
		  and s.created_by is distinct from target.created_by
		  and exists (select 1 from csc.visible_resume_reviews visible where visible.id = s.id)
	)
	insert into csc.resume_review_quotes (review_id, source_review_id, annotations_json, audio_ids, excluded_ids)
	select $1::uuid, s.id, s.annotations_json,
		array(select a.id from csc.resume_review_audio a where a.review_id = s.id), '{}'
	from source s
	union all
	select $1::uuid, q.source_review_id, q.annotations_json, q.audio_ids, q.excluded_ids || s.omitted_quote_ids
	from source s join csc.resume_review_quotes q on q.review_id = s.id`, reviewID, sourceID)
	return err
}

func (s Store) DeleteReview(ctx context.Context, candidateID, reviewID, actorID string, isStaff bool) error {
	if reviewID == "" {
		return ErrInvalid
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := lockCandidateResume(ctx, tx, candidateID); err != nil {
		return err
	}
	var assetID *string
	err = tx.QueryRow(ctx, `delete from csc.resume_reviews
		where id = $1::uuid and candidate_user_id = $2::uuid
		  and ($4 or candidate_user_id = $3::uuid or created_by = $3::uuid)
		returning resume_asset_id::text`, reviewID, candidateID, actorID, isStaff).Scan(&assetID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err := profile.PruneResumeAsset(ctx, tx, assetID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// loadReview reads one review, or the latest visible review of the current
// resume when reviewID is empty. The candidate and review come from a single
// statement so a resume replaced meanwhile cannot mix two versions.
func loadReview(ctx context.Context, db database, candidateID, reviewID string) (Review, error) {
	source := `select * from csc.visible_resume_reviews
		where candidate_user_id = p.auth_user_id and resume_asset_id = p.resume_asset_id and $2 = ''
		order by updated_at desc, created_at desc
		limit 1`
	if reviewID != "" {
		source = `select * from csc.resume_reviews
			where candidate_user_id = p.auth_user_id and id = $2::uuid`
	}
	var review Review
	err := db.QueryRow(ctx, `select p.auth_user_id::text, `+profile.DisplayNameSQL+`, p.resume_asset_id::text, a.updated_at,
		  coalesce(r.id::text, ''), coalesce(r.title, ''), r.created_by::text, coalesce(r.created_by_name, ''),
		  case when r.id is null then p.resume_asset_id else r.resume_asset_id end::text,
		  r.share_token, coalesce(r.share_permission, 'none'),
		  coalesce(r.annotations_json, '{}'), coalesce(r.version, 1), r.updated_by::text, r.updated_at
		from csc.profiles p
		join auth.users u on u.id = p.auth_user_id
		left join csc.profile_assets a on a.id = p.resume_asset_id and a.auth_user_id = p.auth_user_id
		left join lateral (`+source+`) r on true
		where p.auth_user_id = $1::uuid
		  and p.account_status = 'active'
		  and u.deleted_at is null`, candidateID, reviewID).
		Scan(&review.CandidateUserID, &review.CandidateName, &review.CurrentResumeAssetID, &review.ResumeUpdatedAt,
			&review.ID, &review.Title, &review.CreatedBy, &review.CreatedByName,
			&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
			&review.Annotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && review.ID == "" && reviewID != "") {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if review.ID == "" {
		// Do not create an unowned review row on GET; return an empty state.
		review.Revisions = []RevisionSummary{}
		review.AudioNotes = []AudioMeta{}
		var batch pgx.Batch
		queueHistory(&batch, &review)
		err = db.SendBatch(ctx, &batch).Close()
	} else {
		err = loadDetails(ctx, db, &review, false)
	}
	if err != nil {
		return Review{}, err
	}
	return review, nil
}

// loadDetails sends its reads in one batch to avoid a round trip per list.
func loadDetails(ctx context.Context, db database, review *Review, forShared bool) error {
	var batch pgx.Batch
	queueRows(&batch, &review.Revisions, func(rows pgx.Rows, rev *RevisionSummary) error {
		return rows.Scan(&rev.ID, &rev.Version, &rev.EditorName, &rev.Summary, &rev.CreatedAt)
	}, `select id::text, version, editor_name, summary, created_at
		from csc.resume_review_revisions
		where review_id = $1::uuid
		  and resume_asset_id = $2::uuid
		  and version > coalesce((
			select max(a.version) from csc.resume_review_archives a where a.review_id = $1::uuid
		  ), 0)
		order by version desc
		limit 50`, review.ID, review.ResumeAssetID)
	queueRows(&batch, &review.AudioNotes, func(rows pgx.Rows, note *AudioMeta) error {
		return rows.Scan(&note.ID, &note.CommentID, &note.AuthorName, &note.MediaType, &note.DurationMS, &note.CreatedAt, &note.Quoted)
	}, `select a.id::text, a.comment_id, a.author_name, a.media_type,
		  a.duration_ms, a.created_at, a.review_id <> $1::uuid
		from csc.resume_review_audio a
		where a.review_id = $1::uuid or exists (
			select 1 from csc.resume_review_quotes q join csc.resume_reviews target on target.id = q.review_id
			where q.review_id = $1::uuid and a.id = any(q.audio_ids)
			  and not (a.comment_id = any(q.excluded_ids || target.omitted_quote_ids)
			    or a.id::text = any(q.excluded_ids || target.omitted_quote_ids)))
		order by a.created_at asc, a.id`, review.ID)
	queueQuotes(&batch, review, forShared)
	review.Reviews = []ReviewSummary{}
	review.Archives = []ArchiveSummary{}
	if !forShared {
		queueHistory(&batch, review)
	}
	return loadWithAuthors(ctx, db, &batch, review)
}

func queueHistory(batch *pgx.Batch, review *Review) {
	queueRows(batch, &review.Reviews, func(rows pgx.Rows, item *ReviewSummary) error {
		return rows.Scan(&item.ID, &item.Title, &item.CreatedBy, &item.CreatedByName, &item.Version,
			&item.CommentCount, &item.StrokeCount, &item.UpdatedAt, &item.ResumeAssetID)
	}, `select id::text, title, created_by::text, created_by_name, version,
		  case when jsonb_typeof(annotations_json -> 'comments') = 'array' then jsonb_array_length(annotations_json -> 'comments') else 0 end,
		  case when jsonb_typeof(annotations_json -> 'strokes') = 'array' then jsonb_array_length(annotations_json -> 'strokes') else 0 end,
		  updated_at, resume_asset_id::text
		from csc.visible_resume_reviews
		where candidate_user_id = $1::uuid
		order by created_at asc, id`, review.CandidateUserID)
	queueRows(batch, &review.Archives, func(rows pgx.Rows, arch *ArchiveSummary) error {
		return rows.Scan(&arch.ID, &arch.ReviewID, &arch.Version, &arch.CommentCount, &arch.StrokeCount, &arch.ArchivedAt)
	}, `select id::text, review_id::text, version,
		  case when jsonb_typeof(annotations_json -> 'comments') = 'array' then jsonb_array_length(annotations_json -> 'comments') else 0 end,
		  case when jsonb_typeof(annotations_json -> 'strokes') = 'array' then jsonb_array_length(annotations_json -> 'strokes') else 0 end,
		  archived_at
		from csc.resume_review_archives
		where candidate_user_id = $1::uuid
		order by archived_at desc, id`, review.CandidateUserID)
}

func (s Store) Save(ctx context.Context, candidateID, editorID, editorName string, input SaveInput) (Review, error) {
	return s.SaveReview(ctx, candidateID, "", editorID, editorName, input)
}

func (s Store) SaveReview(ctx context.Context, candidateID, reviewID, editorID, editorName string, input SaveInput) (Review, error) {
	if editorID == "" {
		return Review{}, ErrForbidden
	}
	annotations, summary, err := ValidateSaveInput(input)
	if err != nil {
		return Review{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	current, err := lockCandidateForFeedback(ctx, tx, candidateID, editorID)
	if err != nil {
		return Review{}, err
	}
	if !isCurrentResume(current, input.ResumeAssetID) {
		return Review{}, ErrResumeChanged
	}
	newReview := reviewID == ""
	if newReview {
		if !HasFeedback(annotations) {
			return Review{}, ErrEmptyReview
		}
		reviewID = input.DraftID
		if reviewID != "" {
			prior, err := loadReview(ctx, tx, candidateID, reviewID)
			if err == nil {
				if prior.CreatedBy == nil || *prior.CreatedBy != editorID || !isCurrentResume(current, prior.ResumeAssetID) {
					return Review{}, ErrForbidden
				}
				if HasFeedback(prior.Annotations) {
					return prior, nil
				}
				newReview = false // Recording audio may already have saved this draft.
			} else if !errors.Is(err, ErrNotFound) {
				return Review{}, err
			}
		}
		if newReview {
			reviewID, err = insertReviewTx(ctx, tx, candidateID, editorID, editorName, input.DraftID, current)
			if err != nil {
				return Review{}, err
			}
			if err := insertQuotesTx(ctx, tx, reviewID, input.SourceReviewID); err != nil {
				return Review{}, err
			}
		}
	}
	review, err := loadReview(ctx, tx, candidateID, reviewID)
	if err != nil {
		return Review{}, err
	}
	if review.CreatedBy == nil || *review.CreatedBy != editorID {
		return Review{}, ErrForbidden
	}
	if !isCurrentResume(current, review.ResumeAssetID) {
		return Review{}, ErrResumeChanged
	}
	if input.ExpectedVersion != nil && *input.ExpectedVersion != review.Version {
		return Review{}, ErrConflict
	}
	includesQuotes, err := includesQuotedItems(annotations, review.Quotes)
	if err != nil {
		return Review{}, err
	}
	if includesQuotes {
		return Review{}, ErrInvalid
	}
	annotations, err = stampCommentAuthors(annotations, review.Annotations, editorID, editorName)
	if err != nil {
		return Review{}, err
	}
	if len(annotations) > MaxAnnotationsBytes {
		return Review{}, ErrInvalid
	}
	if !HasFeedback(annotations) {
		var hasAudio bool
		if err := tx.QueryRow(ctx, `select exists(select 1 from csc.resume_review_audio where review_id = $1::uuid)`, reviewID).Scan(&hasAudio); err != nil {
			return Review{}, err
		}
		if !hasAudio {
			return Review{}, ErrEmptyReview
		}
	}

	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = $3::uuid,
		    updated_at = now(),
		    omitted_quote_ids = coalesce($5::text[], omitted_quote_ids)
		where id = $1::uuid
		  and created_by = $3::uuid
		  and ($4::integer is null or version = $4)
		returning annotations_json, version, updated_by::text, updated_at`,
		review.ID, []byte(annotations), editorID, input.ExpectedVersion, input.OmittedQuoteIDs).
		Scan(&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		if input.ExpectedVersion != nil {
			return Review{}, ErrConflict
		}
		return Review{}, ErrForbidden
	}
	if err != nil {
		return Review{}, err
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := insertAndPruneRevisionTx(ctx, tx, review.ID, review.ResumeAssetID, review.Version, editorID, editorName, summary, []byte(annotations)); err != nil {
		return Review{}, err
	}

	if err := loadDetails(ctx, tx, &review, false); err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
}

func (s Store) RestoreRevision(ctx context.Context, candidateID, revisionID, editorID, editorName string) (Review, error) {
	if editorID == "" {
		return Review{}, ErrForbidden
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)
	current, err := lockCandidateForFeedback(ctx, tx, candidateID, editorID)
	if err != nil {
		return Review{}, err
	}

	var reviewID string
	var createdBy *string
	var resumeAssetID *string
	var restoredVersion int
	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `select r.id::text, r.created_by::text, r.resume_asset_id::text, rev.version, rev.annotations_json
		from csc.resume_reviews r
		join csc.resume_review_revisions rev on rev.review_id = r.id
		where r.candidate_user_id = $1::uuid
		  and rev.id = $2::uuid
		  and rev.resume_asset_id = r.resume_asset_id
		  and rev.version > coalesce((
			select max(a.version) from csc.resume_review_archives a where a.review_id = r.id
		  ), 0)
		for update of r`,
		candidateID, revisionID).
		Scan(&reviewID, &createdBy, &resumeAssetID, &restoredVersion, &rawAnnotations)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if createdBy == nil || *createdBy != editorID {
		return Review{}, ErrForbidden
	}
	if !isCurrentResume(current, resumeAssetID) {
		return Review{}, ErrResumeChanged
	}
	if !HasFeedback(rawAnnotations) {
		var hasAudio bool
		if err := tx.QueryRow(ctx, `select exists(select 1 from csc.resume_review_audio where review_id = $1::uuid)`, reviewID).Scan(&hasAudio); err != nil {
			return Review{}, err
		}
		if !hasAudio {
			return Review{}, ErrEmptyReview
		}
	}

	var newVersion int
	err = tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = $3::uuid,
		    updated_at = now()
		where id = $1::uuid and created_by = $3::uuid
		returning version`,
		reviewID, rawAnnotations, editorID).Scan(&newVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrForbidden
	}
	if err != nil {
		return Review{}, err
	}

	summary := fmt.Sprintf("Restored v%d", restoredVersion)
	if err := insertAndPruneRevisionTx(ctx, tx, reviewID, resumeAssetID, newVersion, editorID, editorName, summary, rawAnnotations); err != nil {
		return Review{}, err
	}

	review, err := loadReview(ctx, tx, candidateID, reviewID)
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

	current, err := lockCandidateResume(ctx, tx, candidateID)
	if err != nil {
		return ShareSettings{}, err
	}
	review, err := loadReview(ctx, tx, candidateID, reviewID)
	if err != nil {
		return ShareSettings{}, err
	}
	if review.ID == "" {
		return ShareSettings{}, ErrNotFound
	}
	if !isCurrentResume(current, review.ResumeAssetID) {
		return ShareSettings{}, ErrResumeChanged
	}

	token := review.ShareToken
	if permission == "none" {
		token = nil
	} else {
		var shared bool
		err := tx.QueryRow(ctx, `select `+profile.ResumeOpenSQL+` from csc.profiles p
			where p.auth_user_id = $1::uuid`, candidateID).Scan(&shared)
		if err != nil {
			return ShareSettings{}, err
		}
		if !shared {
			return ShareSettings{}, ErrProfileNotShared
		}
	}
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
	var review Review
	var rawAnnotations []byte
	err := s.DB.QueryRow(ctx, `select r.id::text, r.candidate_user_id::text, `+profile.DisplayNameSQL+`,
		  r.title, r.created_by::text, r.created_by_name,
		  r.resume_asset_id::text, r.share_token, r.share_permission,
		  r.annotations_json, r.version, r.updated_by::text, r.updated_at
		from csc.resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		join auth.users u on u.id = p.auth_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and r.resume_asset_id = p.resume_asset_id
		  and `+profile.ResumeOpenSQL+`
		  and p.account_status = 'active'
		  and u.deleted_at is null
		  and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`, token).
		Scan(&review.ID, &review.CandidateUserID, &review.CandidateName,
			&review.Title, &review.CreatedBy, &review.CreatedByName,
			&review.ResumeAssetID, &review.ShareToken, &review.SharePermission,
			&rawAnnotations, &review.Version, &review.UpdatedBy, &review.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	review.Annotations = json.RawMessage(rawAnnotations)

	if err := loadDetails(ctx, s.DB, &review, true); err != nil {
		return Review{}, err
	}
	return review, nil
}

const maxRevisionsPerReview = 50

func insertAndPruneRevisionTx(ctx context.Context, tx pgx.Tx, reviewID string, resumeAssetID *string, version int, editorID, editorName, summary string, annotations []byte) error {
	_, err := tx.Exec(ctx, `insert into csc.resume_review_revisions
		(review_id, resume_asset_id, version, editor_user_id, editor_name, summary, annotations_json)
		values ($1::uuid, $2::uuid, $3, nullif($4, '')::uuid, $5, $6, $7::jsonb)`,
		reviewID, resumeAssetID, version, editorID, editorName, summary, annotations)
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

func (s Store) SaveByShareToken(_ context.Context, _ string, _ string, _ string, _ SaveInput) (Review, error) {
	return Review{}, ErrForbidden
}

// AddSharedComment appends a single comment to a comment-enabled shared review
// without allowing external callers to modify or delete existing feedback.
func (s Store) AddSharedComment(ctx context.Context, token, editorID, editorName string, commentRaw json.RawMessage) (Review, error) {
	if token == "" {
		return Review{}, ErrNotFound
	}
	var incoming map[string]any
	if err := json.Unmarshal(commentRaw, &incoming); err != nil || incoming == nil {
		return Review{}, ErrInvalid
	}
	bodyStr, _ := incoming["body"].(string)
	if strings.TrimSpace(bodyStr) == "" {
		return Review{}, ErrInvalid
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)

	var reviewID, candidateID, permission string
	if err := tx.QueryRow(ctx, `select candidate_user_id::text from csc.resume_reviews
		where share_token = $1`, token).Scan(&candidateID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Review{}, ErrNotFound
		}
		return Review{}, err
	}
	if _, err := lockCandidateResume(ctx, tx, candidateID); err != nil {
		return Review{}, err
	}
	var rawAnnotations []byte
	err = tx.QueryRow(ctx, `select r.id::text, r.candidate_user_id::text, r.share_permission, r.annotations_json
		from csc.resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		join auth.users u on u.id = p.auth_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and r.resume_asset_id = p.resume_asset_id
		  and `+profile.ResumeOpenSQL+`
		  and p.account_status = 'active'
		  and u.deleted_at is null
		  and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())
		for update of r`, token).
		Scan(&reviewID, &candidateID, &permission, &rawAnnotations)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if permission != "comment" {
		return Review{}, ErrForbidden
	}

	state := map[string]any{}
	if len(rawAnnotations) > 0 {
		_ = json.Unmarshal(rawAnnotations, &state)
	}
	comments, _ := state["comments"].([]any)
	if idStr, _ := incoming["id"].(string); idStr == "" {
		cid, err := GenerateShareToken()
		if err != nil {
			return Review{}, err
		}
		incoming["id"] = "cmt_" + cid[:12]
	}
	if editorID != "" {
		incoming["authorId"] = editorID
	} else {
		incoming["authorId"] = "shared"
	}
	if editorName != "" {
		incoming["authorName"] = editorName
	} else {
		incoming["authorName"] = "Guest reviewer"
	}
	incoming["resolved"] = false
	state["comments"] = append(comments, incoming)

	updatedBytes, err := json.Marshal(state)
	if err != nil || len(updatedBytes) > MaxAnnotationsBytes {
		return Review{}, ErrInvalid
	}

	var resumeAssetID *string
	var newVersion int
	if err := tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = nullif($3, '')::uuid,
		    updated_at = now()
		where id = $1::uuid
		returning resume_asset_id::text, version`,
		reviewID, updatedBytes, editorID).Scan(&resumeAssetID, &newVersion); err != nil {
		return Review{}, err
	}

	if err := insertAndPruneRevisionTx(ctx, tx, reviewID, resumeAssetID, newVersion, editorID, editorName, "Added shared comment", updatedBytes); err != nil {
		return Review{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return s.GetByShareToken(ctx, token)
}

// RespondToReview lets the resume owner accept/reject rewrite suggestions or
// mark comments resolved without altering reviewer comments or drawings.
func (s Store) RespondToReview(ctx context.Context, candidateID, reviewID, actorID string, input RespondInput) (Review, error) {
	if actorID == "" || actorID != candidateID {
		return Review{}, ErrForbidden
	}
	if reviewID == "" {
		return Review{}, ErrInvalid
	}
	commentID, err := ValidateRespondInput(input)
	if err != nil {
		return Review{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Review{}, err
	}
	defer tx.Rollback(ctx)
	current, err := lockCandidateResume(ctx, tx, candidateID)
	if err != nil {
		return Review{}, err
	}

	var rawAnnotations []byte
	var assetID *string
	err = tx.QueryRow(ctx, `select annotations_json, resume_asset_id::text
		from csc.resume_reviews
		where id = $1::uuid and candidate_user_id = $2::uuid
		for update`, reviewID, candidateID).Scan(&rawAnnotations, &assetID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Review{}, ErrNotFound
	}
	if err != nil {
		return Review{}, err
	}
	if !isCurrentResume(current, assetID) {
		return Review{}, ErrResumeChanged
	}

	state := map[string]any{}
	if len(rawAnnotations) > 0 {
		_ = json.Unmarshal(rawAnnotations, &state)
	}

	comments, _ := state["comments"].([]any)
	found := false
	for i, rawC := range comments {
		cMap, ok := rawC.(map[string]any)
		if !ok {
			continue
		}
		if id, _ := cMap["id"].(string); id == commentID {
			found = true
			if input.Resolved != nil {
				cMap["resolved"] = *input.Resolved
				comments[i] = cMap
			}
			break
		}
	}
	if !found {
		return Review{}, ErrNotFound
	}
	state["comments"] = comments

	if input.RewriteDecision != nil {
		rewrites, _ := state["acceptedRewrites"].(map[string]any)
		if rewrites == nil {
			rewrites = map[string]any{}
		}
		if *input.RewriteDecision == "pending" {
			delete(rewrites, commentID)
		} else {
			rewrites[commentID] = *input.RewriteDecision
		}
		state["acceptedRewrites"] = rewrites
	}

	updatedBytes, err := json.Marshal(state)
	if err != nil || len(updatedBytes) > MaxAnnotationsBytes {
		return Review{}, ErrInvalid
	}

	var resumeAssetID *string
	var newVersion int
	if err := tx.QueryRow(ctx, `update csc.resume_reviews
		set annotations_json = $2::jsonb,
		    version = version + 1,
		    updated_by = $3::uuid,
		    updated_at = now()
		where id = $1::uuid and candidate_user_id = $3::uuid
		returning resume_asset_id::text, version`,
		reviewID, updatedBytes, actorID).Scan(&resumeAssetID, &newVersion); err != nil {
		return Review{}, err
	}
	if err := insertAndPruneRevisionTx(ctx, tx, reviewID, resumeAssetID, newVersion, actorID, "", "Updated feedback status", updatedBytes); err != nil {
		return Review{}, err
	}

	review, err := loadReview(ctx, tx, candidateID, reviewID)
	if err != nil {
		return Review{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Review{}, err
	}
	return review, nil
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
		join auth.users u on u.id = p.auth_user_id
		join csc.profile_assets a on a.id = r.resume_asset_id and a.auth_user_id = p.auth_user_id
		where r.share_token = $1
		  and r.share_permission in ('view', 'comment')
		  and r.resume_asset_id is not null
		  and p.resume_asset_id = r.resume_asset_id
		  and `+profile.ResumeOpenSQL+`
		  and p.account_status = 'active' and u.deleted_at is null and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`, token).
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
	return s.SaveReviewAudio(ctx, candidateID, reviewID, commentID, authorID, authorName, rawMediaType, durationMS, data, AudioTarget{})
}

func (s Store) SaveReviewAudio(ctx context.Context, candidateID, reviewID, commentID, authorID, authorName, rawMediaType string, durationMS int, data []byte, target AudioTarget) (AudioMeta, error) {
	cid, media, err := ValidateAudio(commentID, rawMediaType, durationMS, data)
	if err != nil {
		return AudioMeta{}, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return AudioMeta{}, err
	}
	defer tx.Rollback(ctx)

	current, err := lockCandidateForFeedback(ctx, tx, candidateID, authorID)
	if err != nil {
		return AudioMeta{}, err
	}
	if !isCurrentResume(current, target.ResumeAssetID) {
		return AudioMeta{}, ErrResumeChanged
	}
	if reviewID == "" {
		if target.DraftID == "" {
			return AudioMeta{}, ErrInvalid
		}
		reviewID = target.DraftID
		var existing bool
		err := tx.QueryRow(ctx, `select exists(select 1 from csc.resume_reviews
			where id = $1::uuid and candidate_user_id = $2::uuid and created_by = $3::uuid)`, reviewID, candidateID, authorID).Scan(&existing)
		if err != nil {
			return AudioMeta{}, err
		}
		if !existing {
			reviewID, err = insertReviewTx(ctx, tx, candidateID, authorID, authorName, target.DraftID, current)
			if err != nil {
				return AudioMeta{}, err
			}
			if err := insertQuotesTx(ctx, tx, reviewID, target.SourceReviewID); err != nil {
				return AudioMeta{}, err
			}
		}
	}
	review, err := loadReview(ctx, tx, candidateID, reviewID)
	if err != nil {
		return AudioMeta{}, err
	}
	if review.ID == "" {
		return AudioMeta{}, ErrNotFound
	}
	if review.CreatedBy == nil || *review.CreatedBy != authorID {
		return AudioMeta{}, ErrForbidden
	}
	if !isCurrentResume(current, review.ResumeAssetID) {
		return AudioMeta{}, ErrResumeChanged
	}

	meta := AudioMeta{ReviewID: reviewID}
	err = tx.QueryRow(ctx, `insert into csc.resume_review_audio
		(id, review_id, comment_id, author_user_id, author_name, media_type, bytes, duration_ms)
		values (coalesce(nullif($8, '')::uuid, gen_random_uuid()), $1::uuid, $2, $3::uuid, $4, $5, $6, $7)
		on conflict (id) do nothing
		returning id::text, comment_id, author_name, media_type, duration_ms, created_at`,
		reviewID, cid, authorID, authorName, media, data, durationMS, target.AudioID).
		Scan(&meta.ID, &meta.CommentID, &meta.AuthorName, &meta.MediaType, &meta.DurationMS, &meta.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `select id::text, comment_id, author_name, media_type, duration_ms, created_at
			from csc.resume_review_audio where id = $1::uuid and review_id = $2::uuid`,
			target.AudioID, reviewID).Scan(&meta.ID, &meta.CommentID, &meta.AuthorName, &meta.MediaType, &meta.DurationMS, &meta.CreatedAt)
	}
	if err != nil {
		return AudioMeta{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AudioMeta{}, err
	}
	return meta, nil
}

func (s Store) GetAudioAuthorized(ctx context.Context, audioID, shareToken, viewerID string, isStaff bool) (AudioBlob, error) {
	if shareToken != "" {
		var allowed bool
		err := s.DB.QueryRow(ctx, `select exists(
			select 1
			from csc.resume_review_audio a
			join csc.resume_reviews r on r.share_token = $2
			join csc.profiles p on p.auth_user_id = r.candidate_user_id
			join auth.users u on u.id = p.auth_user_id
			where a.id = $1::uuid
			  and (r.id = a.review_id or exists (
				select 1 from csc.resume_review_quotes q
				where q.review_id = r.id and a.id = any(q.audio_ids)
				  and not (a.comment_id = any(q.excluded_ids || r.omitted_quote_ids)
				    or a.id::text = any(q.excluded_ids || r.omitted_quote_ids))))
			  and r.share_permission in ('view', 'comment')
			  and r.resume_asset_id = p.resume_asset_id
			  and `+profile.ResumeOpenSQL+`
			  and p.account_status = 'active'
			  and u.deleted_at is null
			  and not u.is_anonymous
			  and (u.banned_until is null or u.banned_until <= now())
		)`, audioID, shareToken).Scan(&allowed)
		if err != nil {
			return AudioBlob{}, err
		}
		if !allowed {
			return AudioBlob{}, ErrForbidden
		}
		return s.GetAudio(ctx, audioID)
	}
	if viewerID == "" {
		return AudioBlob{}, ErrForbidden
	}
	var allowed bool
	err := s.DB.QueryRow(ctx, `select exists(
		select 1
		from csc.resume_review_audio a
		join csc.resume_reviews r on r.id = a.review_id
		join csc.profiles p on p.auth_user_id = r.candidate_user_id
		join auth.users u on u.id = p.auth_user_id
		where a.id = $1::uuid
		  and p.account_status = 'active'
		  and u.deleted_at is null
		  and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())
		  and (
			r.candidate_user_id = $2::uuid
			or $3
			or `+profile.ResumeOpenSQL+`
		  )
	)`, audioID, viewerID, isStaff).Scan(&allowed)
	if err != nil {
		return AudioBlob{}, err
	}
	if !allowed {
		return AudioBlob{}, ErrForbidden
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

func (s Store) CheckCandidateAccess(ctx context.Context, candidateID, viewerID string, isStaff bool) error {
	return s.canAccessCandidate(ctx, candidateID, viewerID, isStaff)
}

func (s Store) ResumePDF(ctx context.Context, candidateID, assetID, viewerID string, isStaff bool) ([]byte, error) {
	var pdf []byte
	err := s.DB.QueryRow(ctx, `select a.bytes
		from csc.profiles p
		join auth.users u on u.id = p.auth_user_id
		join csc.profile_assets a on a.auth_user_id = p.auth_user_id and a.kind = 'resume'
		where p.auth_user_id = $1::uuid and a.id = $2::uuid
		  and (p.auth_user_id = $3::uuid or $4 or `+profile.ResumeOpenSQL+`)
		  and p.account_status = 'active' and u.deleted_at is null and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())
		  and (p.resume_asset_id = a.id or exists (
		    select 1 from csc.visible_resume_reviews r
		    where r.candidate_user_id = p.auth_user_id and r.resume_asset_id = a.id
		  ))`, candidateID, assetID, viewerID, isStaff).Scan(&pdf)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return pdf, err
}

func (s Store) canAccessCandidate(ctx context.Context, candidateID, viewerID string, isStaff bool) error {
	return s.withCandidateAccess(ctx, candidateID, viewerID, isStaff, new(pgx.Batch))
}

// withCandidateAccess sends reads together with the access check that guards
// them, saving a round trip. Callers must discard the results on any error.
func (s Store) withCandidateAccess(ctx context.Context, candidateID, viewerID string, isStaff bool, reads *pgx.Batch) error {
	if viewerID == "" {
		return ErrForbidden
	}
	// Kept out of the callback's result: pgx drops its prepared statements
	// when a batch reports an error.
	denied := ErrNotFound
	var batch pgx.Batch
	batch.Queue(`select (
		p.auth_user_id = $2::uuid
		or $3
		or `+profile.ResumeOpenSQL+`
	)
	from csc.profiles p
	join auth.users u on u.id = p.auth_user_id
	where p.auth_user_id = $1::uuid
	  and p.account_status = 'active'
	  and u.deleted_at is null
	  and not u.is_anonymous
	  and (u.banned_until is null or u.banned_until <= now())`, candidateID, viewerID, isStaff).Query(func(rows pgx.Rows) error {
		for rows.Next() {
			var allowed bool
			if err := rows.Scan(&allowed); err != nil {
				return err
			}
			denied = ErrForbidden
			if allowed {
				denied = nil
			}
		}
		return rows.Err()
	})
	batch.QueuedQueries = append(batch.QueuedQueries, reads.QueuedQueries...)
	if err := s.DB.SendBatch(ctx, &batch).Close(); err != nil {
		return err
	}
	return denied
}

func (s Store) GetArchive(ctx context.Context, candidateID, archiveID, viewerID string, isStaff bool) (ArchiveDetail, error) {
	if err := s.canAccessCandidate(ctx, candidateID, viewerID, isStaff); err != nil {
		return ArchiveDetail{}, err
	}
	var out ArchiveDetail
	var rawAnnotations []byte
	err := s.DB.QueryRow(ctx, `select a.id::text, a.review_id::text, a.candidate_user_id::text,
		  a.version, a.annotations_json, a.archived_at, r.created_by::text, r.created_by_name
		from csc.resume_review_archives a join csc.resume_reviews r on r.id = a.review_id
		where a.id = $1::uuid and a.candidate_user_id = $2::uuid`, archiveID, candidateID).
		Scan(&out.ID, &out.ReviewID, &out.CandidateUserID, &out.Version, &rawAnnotations, &out.ArchivedAt, &out.CreatedBy, &out.CreatedByName)
	if errors.Is(err, pgx.ErrNoRows) {
		return ArchiveDetail{}, ErrNotFound
	}
	if err != nil {
		return ArchiveDetail{}, err
	}
	out.Annotations = json.RawMessage(rawAnnotations)
	return out, nil
}

func (s Store) DeleteArchive(ctx context.Context, candidateID, archiveID, actorID string, isStaff bool) error {
	tag, err := s.DB.Exec(ctx, `delete from csc.resume_review_archives a using csc.resume_reviews r
		where a.id = $1::uuid and a.candidate_user_id = $2::uuid and r.id = a.review_id
		  and ($4 or a.candidate_user_id = $3::uuid or r.created_by = $3::uuid)`,
		archiveID, candidateID, actorID, isStaff)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

func (s Store) ListUnavailableOwnReviews(ctx context.Context, actorID string) ([]UnavailableReview, error) {
	rows, err := s.DB.Query(ctx, `with unavailable as (
		select p.auth_user_id
		from csc.profiles p
		where p.auth_user_id <> $1::uuid and (not `+profile.ResumeOpenSQL+` or p.resume_asset_id is null)
	)
	select r.id::text, r.candidate_user_id::text, false, r.updated_at
	from csc.visible_resume_reviews r join unavailable p on p.auth_user_id = r.candidate_user_id
	where r.created_by = $1::uuid
	union all
	select a.id::text, a.candidate_user_id::text, true, a.archived_at
	from csc.resume_review_archives a join csc.resume_reviews r on r.id = a.review_id
	join unavailable p on p.auth_user_id = a.candidate_user_id
	where r.created_by = $1::uuid
	order by 4 desc, 1`, actorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	reviews := []UnavailableReview{}
	for rows.Next() {
		var review UnavailableReview
		if err := rows.Scan(&review.ID, &review.CandidateID, &review.Archived, &review.UpdatedAt); err != nil {
			return nil, err
		}
		reviews = append(reviews, review)
	}
	return reviews, rows.Err()
}

func (s Store) GetArchivePDF(ctx context.Context, candidateID, archiveID, viewerID string, isStaff bool) ([]byte, error) {
	if err := s.canAccessCandidate(ctx, candidateID, viewerID, isStaff); err != nil {
		return nil, err
	}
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
