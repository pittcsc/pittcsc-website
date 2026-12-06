-- Archive prior reviewed resume PDFs + annotations when a candidate re-uploads a new resume.
-- Private to the Go API in schema csc (RLS enabled, revoked from browser roles).

create table csc.resume_review_archives (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references csc.resume_reviews(id) on delete cascade,
  candidate_user_id uuid not null references csc.profiles(auth_user_id) on delete cascade,
  resume_sha256 text not null,
  resume_bytes bytea not null check (octet_length(resume_bytes) between 1 and 10485760),
  annotations_json jsonb not null default '{}'::jsonb,
  version integer not null check (version >= 1),
  archived_at timestamptz not null default now()
);

create index resume_review_archives_candidate_idx
  on csc.resume_review_archives (candidate_user_id, archived_at desc);

revoke all on table csc.resume_review_archives
  from public, anon, authenticated;
alter table csc.resume_review_archives enable row level security;
