-- Collaborative resume review state, revision snapshots, and voice note audio.
-- Private to the Go API in schema csc (RLS enabled, revoked from browser roles).

create table csc.resume_reviews (
  id uuid primary key default gen_random_uuid(),
  candidate_user_id uuid not null unique references csc.profiles(auth_user_id) on delete cascade,
  resume_asset_id uuid references csc.profile_assets(id) on delete set null,
  share_token text unique,
  share_permission text not null default 'none'
    check (share_permission in ('none', 'view', 'comment')),
  annotations_json jsonb not null default '{}'::jsonb,
  version integer not null default 1 check (version >= 1),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table csc.resume_review_revisions (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references csc.resume_reviews(id) on delete cascade,
  version integer not null check (version >= 1),
  editor_user_id uuid references auth.users(id) on delete set null,
  editor_name text not null default '',
  summary text not null default '',
  annotations_json jsonb not null,
  created_at timestamptz not null default now(),
  unique (review_id, version)
);

create index resume_review_revisions_review_idx
  on csc.resume_review_revisions (review_id, version desc);

create table csc.resume_review_audio (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references csc.resume_reviews(id) on delete cascade,
  comment_id text not null check (char_length(comment_id) between 1 and 128),
  author_user_id uuid references auth.users(id) on delete set null,
  author_name text not null default '',
  media_type text not null check (media_type in ('audio/webm', 'audio/mp4', 'audio/ogg')),
  bytes bytea not null check (octet_length(bytes) between 1 and 5242880),
  duration_ms integer not null default 0 check (duration_ms >= 0 and duration_ms <= 600000),
  created_at timestamptz not null default now()
);

create index resume_review_audio_review_idx
  on csc.resume_review_audio (review_id, created_at asc);

revoke all on table csc.resume_reviews, csc.resume_review_revisions, csc.resume_review_audio
  from public, anon, authenticated;
alter table csc.resume_reviews enable row level security;
alter table csc.resume_review_revisions enable row level security;
alter table csc.resume_review_audio enable row level security;
