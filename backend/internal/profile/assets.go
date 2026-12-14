package profile

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type Asset struct {
	MediaType string
	Bytes     []byte
	UpdatedAt time.Time
}

func lockAssetOwner(ctx context.Context, tx pgx.Tx, authUserID string) (*string, error) {
	var status string
	var resumeID *string
	err := tx.QueryRow(ctx, `select account_status, resume_asset_id::text
		from csc.profiles where auth_user_id = $1::uuid for update`, authUserID).Scan(&status, &resumeID)
	if err == nil && status != "active" {
		return nil, ErrSuspended
	}
	return resumeID, err
}

func (s Store) PutAsset(ctx context.Context, authUserID, kind, mediaType string, data []byte) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	previousResume, err := lockAssetOwner(ctx, tx, authUserID)
	if err != nil {
		return err
	}
	if kind == "resume" && previousResume != nil {
		var identical bool
		if err := tx.QueryRow(ctx, `select bytes = $2 from csc.profile_assets where id = $1::uuid`, previousResume, data).Scan(&identical); err != nil {
			return err
		}
		if identical {
			return tx.Commit(ctx)
		}
	}

	insert := `insert into csc.profile_assets (auth_user_id, kind, media_type, bytes)
		values ($1::uuid, $2, $3, $4)`
	column := "resume_asset_id"
	if kind == "avatar" {
		column = "avatar_asset_id"
		insert += ` on conflict (auth_user_id) where kind = 'avatar' do update
			set media_type = excluded.media_type, bytes = excluded.bytes, updated_at = now()`
	}
	var id string
	if err := tx.QueryRow(ctx, insert+` returning id::text`, authUserID, kind, mediaType, data).Scan(&id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `update csc.profiles set `+column+` = $2::uuid, updated_at = now()
		where auth_user_id = $1::uuid`, authUserID, id); err != nil {
		return err
	}
	if kind == "resume" {
		if err := retireResume(ctx, tx, authUserID, previousResume); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func retireResume(ctx context.Context, tx pgx.Tx, authUserID string, previousResume *string) error {
	if _, err := tx.Exec(ctx, `update csc.resume_reviews set share_token = null, share_permission = 'none'
		where candidate_user_id = $1::uuid and share_token is not null`, authUserID); err != nil {
		return err
	}
	return PruneResumeAsset(ctx, tx, previousResume)
}

// PruneResumeAsset runs while holding the candidate's profile lock.
func PruneResumeAsset(ctx context.Context, tx pgx.Tx, resumeID *string) error {
	if resumeID == nil {
		return nil
	}
	_, err := tx.Exec(ctx, `delete from csc.profile_assets a
		where a.id = $1::uuid and a.kind = 'resume'
		  and not exists (select 1 from csc.profiles p where p.resume_asset_id = a.id)
		  and not exists (select 1 from csc.resume_reviews r where r.resume_asset_id = a.id)`, resumeID)
	return err
}

func (s Store) GetAsset(ctx context.Context, authUserID, kind string) (Asset, error) {
	var asset Asset
	err := s.DB.QueryRow(ctx, `
		select a.media_type, a.bytes, a.updated_at
		from csc.profiles p
		join csc.profile_assets a on a.id = case $2 when 'resume' then p.resume_asset_id else p.avatar_asset_id end
		where p.auth_user_id = $1::uuid and a.kind = $2 and p.account_status = 'active'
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
	previousResume, err := lockAssetOwner(ctx, tx, authUserID)
	if err != nil {
		return err
	}
	column := "avatar_asset_id"
	if kind == "resume" {
		column = "resume_asset_id"
	}
	if _, err := tx.Exec(ctx, `update csc.profiles set `+column+` = null, updated_at = now()
		where auth_user_id = $1::uuid`, authUserID); err != nil {
		return err
	}
	if kind == "resume" {
		err = retireResume(ctx, tx, authUserID, previousResume)
	} else {
		_, err = tx.Exec(ctx, `delete from csc.profile_assets where auth_user_id = $1::uuid and kind = $2`, authUserID, kind)
	}
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
