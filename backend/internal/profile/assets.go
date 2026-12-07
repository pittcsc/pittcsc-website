package profile

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"github.com/jackc/pgx/v5"
	"time"
)

type Asset struct {
	MediaType string
	Bytes     []byte
	UpdatedAt time.Time
}

func (s Store) PutAsset(ctx context.Context, authUserID, kind, mediaType string, data []byte) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var status string
	err = tx.QueryRow(ctx, `select account_status from csc.profiles where auth_user_id = $1::uuid for update`, authUserID).Scan(&status)
	if err != nil {
		return err
	}
	if status != "active" {
		return ErrSuspended
	}
	if kind == "resume" {
		if err := archiveReviewedResumeTx(ctx, tx, authUserID, data); err != nil {
			return err
		}
	}
	var id string
	err = tx.QueryRow(ctx, `
		insert into csc.profile_assets (auth_user_id, kind, media_type, bytes)
		values ($1::uuid, $2, $3, $4)
		on conflict (auth_user_id, kind) do update set media_type = excluded.media_type,
		  bytes = excluded.bytes, updated_at = now()
		returning id::text
	`, authUserID, kind, mediaType, data).Scan(&id)
	if err != nil {
		return err
	}
	column := "avatar_asset_id"
	if kind == "resume" {
		column = "resume_asset_id"
	}
	_, err = tx.Exec(ctx, `update csc.profiles set `+column+` = $2::uuid, updated_at = now() where auth_user_id = $1::uuid`, authUserID, id)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func archiveReviewedResumeTx(ctx context.Context, tx pgx.Tx, authUserID string, newData []byte) error {
	var oldBytes []byte
	err := tx.QueryRow(ctx, `
		select bytes from csc.profile_assets
		where auth_user_id = $1::uuid and kind = 'resume'
	`, authUserID).Scan(&oldBytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	oldSum := sha256.Sum256(oldBytes)
	newSum := sha256.Sum256(newData)
	if oldSum == newSum {
		return nil
	}
	return resetReviewedResumeTx(ctx, tx, authUserID, oldBytes, oldSum)
}

func resetReviewedResumeTx(ctx context.Context, tx pgx.Tx, authUserID string, oldBytes []byte, oldSum [32]byte) error {
	type pendingArchive struct {
		reviewID    string
		annotations []byte
		version     int
	}
	var toArchive []pendingArchive
	rows, err := tx.Query(ctx, `
		select id::text, annotations_json, version
		from csc.resume_reviews
		where candidate_user_id = $1::uuid
		  and (
			(jsonb_typeof(annotations_json -> 'comments') = 'array' and jsonb_array_length(annotations_json -> 'comments') > 0) or
			(jsonb_typeof(annotations_json -> 'strokes') = 'array' and jsonb_array_length(annotations_json -> 'strokes') > 0) or
			(jsonb_typeof(annotations_json -> 'scanPins') = 'array' and jsonb_array_length(annotations_json -> 'scanPins') > 0) or
			(jsonb_typeof(annotations_json -> 'scanFlags') = 'array' and jsonb_array_length(annotations_json -> 'scanFlags') > 0)
		  )
		for update
	`, authUserID)
	if err != nil {
		return err
	}
	for rows.Next() {
		var item pendingArchive
		if err := rows.Scan(&item.reviewID, &item.annotations, &item.version); err != nil {
			rows.Close()
			return err
		}
		toArchive = append(toArchive, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	if len(toArchive) > 0 {
		oldHash := hex.EncodeToString(oldSum[:])
		for _, item := range toArchive {
			if _, err := tx.Exec(ctx, `
				insert into csc.resume_review_archives
					(review_id, candidate_user_id, resume_sha256, resume_bytes, annotations_json, version)
				values ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6)
			`, item.reviewID, authUserID, oldHash, oldBytes, item.annotations, item.version); err != nil {
				return err
			}
		}
	}

	// Clear old-PDF voice notes and revision snapshots so they cannot bleed onto
	// a replacement PDF (PutAsset reuses profile_assets.id on conflict).
	if _, err := tx.Exec(ctx, `
		delete from csc.resume_review_audio
		where review_id in (select id from csc.resume_reviews where candidate_user_id = $1::uuid)
	`, authUserID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		delete from csc.resume_review_revisions
		where review_id in (select id from csc.resume_reviews where candidate_user_id = $1::uuid)
	`, authUserID); err != nil {
		return err
	}

	// Reset annotations and revoke active share links from the previous resume.
	_, err = tx.Exec(ctx, `
		update csc.resume_reviews
		set annotations_json = '{}'::jsonb,
		    share_token = null,
		    share_permission = 'none',
		    version = version + 1,
		    updated_by = $1::uuid,
		    updated_at = now()
		where candidate_user_id = $1::uuid
	`, authUserID)
	return err
}

func (s Store) GetAsset(ctx context.Context, authUserID, kind string) (Asset, error) {
	var asset Asset
	err := s.DB.QueryRow(ctx, `
		select a.media_type, a.bytes, a.updated_at from csc.profile_assets a
		join csc.profiles p on p.auth_user_id = a.auth_user_id
		where a.auth_user_id = $1::uuid and a.kind = $2 and p.account_status = 'active'
	`, authUserID, kind).Scan(&asset.MediaType, &asset.Bytes, &asset.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Asset{}, ErrNotFound
	}
	return asset, err
}

func (s Store) DeleteAsset(ctx context.Context, authUserID, kind string) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var status string
	err = tx.QueryRow(ctx, `select account_status from csc.profiles where auth_user_id = $1::uuid for update`, authUserID).Scan(&status)
	if err != nil {
		return err
	}
	if status != "active" {
		return ErrSuspended
	}
	column := "avatar_asset_id"
	if kind == "resume" {
		column = "resume_asset_id"
	}
	_, err = tx.Exec(ctx, `update csc.profiles set `+column+` = null, updated_at = now() where auth_user_id = $1::uuid`, authUserID)
	if err != nil {
		return err
	}
	if kind == "resume" {
		var oldBytes []byte
		err = tx.QueryRow(ctx, `select bytes from csc.profile_assets where auth_user_id = $1::uuid and kind = 'resume'`, authUserID).Scan(&oldBytes)
		if err == nil {
			if err := resetReviewedResumeTx(ctx, tx, authUserID, oldBytes, sha256.Sum256(oldBytes)); err != nil {
				return err
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	_, err = tx.Exec(ctx, `delete from csc.profile_assets where auth_user_id = $1::uuid and kind = $2`, authUserID, kind)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
