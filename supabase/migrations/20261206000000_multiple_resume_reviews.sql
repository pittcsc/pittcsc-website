-- Allow multiple independent reviews per candidate so staff can either stack
-- feedback on an existing review or start a brand new review.

alter table csc.resume_reviews
  drop constraint if exists resume_reviews_candidate_user_id_key;

alter table csc.resume_reviews
  add column if not exists title text not null default '',
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists created_by_name text not null default '',
  add column if not exists created_at timestamptz not null default now();

create index if not exists resume_reviews_candidate_updated_idx
  on csc.resume_reviews (candidate_user_id, updated_at desc);
