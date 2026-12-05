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

	var reviewID string
	var annotations []byte
	var version int
	err = tx.QueryRow(ctx, `
		select id::text, annotations_json, version
		from csc.resume_reviews
		where candidate_user_id = $1::uuid
		for update
	`, authUserID).Scan(&reviewID, &annotations, &version)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}

	// Only archive if the review actually has feedback (comments, strokes, etc.).
	var hasContent bool
	err = tx.QueryRow(ctx, `
		select (
			coalesce(jsonb_array_length($1::jsonb -> 'comments'), 0) > 0 or
			coalesce(jsonb_array_length($1::jsonb -> 'strokes'), 0) > 0 or
			coalesce(jsonb_array_length($1::jsonb -> 'scanPins'), 0) > 0 or
			coalesce(jsonb_array_length($1::jsonb -> 'scanFlags'), 0) > 0
		)
	`, annotations).Scan(&hasContent)
	if err != nil {
		return err
	}
	if !hasContent {
		return nil
	}

	oldHash := hex.EncodeToString(oldSum[:])
	_, err = tx.Exec(ctx, `
		insert into csc.resume_review_archives
			(review_id, candidate_user_id, resume_sha256, resume_bytes, annotations_json, version)
		values ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6)
	`, reviewID, authUserID, oldHash, oldBytes, annotations, version)
	if err != nil {
		return err
	}

	_, err = tx.Exec(ctx, `
		update csc.resume_reviews
		set annotations_json = '{}'::jsonb,
		    version = version + 1,
		    updated_by = $2::uuid,
		    updated_at = now()
		where id = $1::uuid
	`, reviewID, authUserID)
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
	_, err = tx.Exec(ctx, `delete from csc.profile_assets where auth_user_id = $1::uuid and kind = $2`, authUserID, kind)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
