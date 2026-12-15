package profile

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// SetDetailsShared records the verified owner's explicit sharing choice.
// The row update and migration trigger serialize with profile/status changes.
func (s Store) SetDetailsShared(ctx context.Context, authUserID string, shared bool) (Record, error) {
	var id string
	err := s.DB.QueryRow(ctx, `update csc.profiles set details_shared = $2
		where auth_user_id = $1::uuid and account_status = 'active'
		and first_name is not null and last_name is not null
		and graduation_year is not null and cardinality(majors) > 0
		returning id::text`, authUserID, shared).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		record, lookupErr := s.Get(ctx, authUserID)
		if lookupErr != nil {
			return Record{}, lookupErr
		}
		if !record.Complete {
			return Record{}, ErrIncomplete
		}
		return Record{}, ErrInvalid
	}
	if err != nil {
		return Record{}, err
	}
	return s.Get(ctx, authUserID)
}

// ResumeOpenSQL is true while other members may see the resume of profile p.
// Every resume visibility check uses it so the two choices cannot drift apart.
const ResumeOpenSQL = `(p.details_shared and p.resume_shared)`

// SetResumeShared records the verified owner's choice to keep the resume on
// review or take it off. It never changes profile sharing. Safe to repeat.
func (s Store) SetResumeShared(ctx context.Context, authUserID string, shared bool) (Record, error) {
	var id string
	// Taking the resume off also answers an open invitation, so the member is
	// not asked to share the resume they just withdrew.
	err := s.DB.QueryRow(ctx, `update csc.profiles set resume_shared = $2,
		  resume_share_prompt = case when not $2 and resume_share_prompt = 'pending'
		    then 'dismissed' else resume_share_prompt end
		where auth_user_id = $1::uuid and account_status = 'active'
		returning id::text`, authUserID, shared).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		if _, lookupErr := s.Get(ctx, authUserID); lookupErr != nil {
			return Record{}, lookupErr
		}
		return Record{}, ErrInvalid
	}
	if err != nil {
		return Record{}, err
	}
	return s.Get(ctx, authUserID)
}

// AnswerResumeSharePrompt records the member's answer to the invitation to
// share a resume for review. Share turns profile sharing and resume sharing
// on, which is what makes an uploaded resume open for review, and needs a
// resume on file.
// Both answers are safe to repeat.
func (s Store) AnswerResumeSharePrompt(ctx context.Context, authUserID string, share bool) (Record, error) {
	if !share {
		// Only an open invitation can be dismissed, so a late "not now" cannot
		// overwrite the record that the member shared.
		if _, err := s.DB.Exec(ctx, `update csc.profiles set resume_share_prompt = 'dismissed'
			where auth_user_id = $1::uuid and account_status = 'active'
			and resume_share_prompt = 'pending'`, authUserID); err != nil {
			return Record{}, err
		}
		return s.Get(ctx, authUserID)
	}
	var id string
	err := s.DB.QueryRow(ctx, `update csc.profiles
		set details_shared = true, resume_shared = true,
		  resume_share_prompt = case when resume_share_prompt = 'none' then 'none' else 'shared' end
		where auth_user_id = $1::uuid and account_status = 'active'
		and first_name is not null and last_name is not null
		and graduation_year is not null and cardinality(majors) > 0
		and resume_asset_id is not null
		returning id::text`, authUserID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		record, lookupErr := s.Get(ctx, authUserID)
		if lookupErr != nil {
			return Record{}, lookupErr
		}
		if !record.Complete {
			return Record{}, ErrIncomplete
		}
		return Record{}, ErrNoResume
	}
	if err != nil {
		return Record{}, err
	}
	return s.Get(ctx, authUserID)
}
