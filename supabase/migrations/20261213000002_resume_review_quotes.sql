alter table csc.resume_reviews add column omitted_quote_ids text[] not null default '{}';

-- Keep quoted feedback separate from the builder's own annotation snapshots.
-- Deleting the original review removes its quotes, including transitive quotes.
create table csc.resume_review_quotes (
  review_id uuid not null references csc.resume_reviews(id) on delete cascade,
  source_review_id uuid not null references csc.resume_reviews(id) on delete cascade,
  annotations_json jsonb not null,
  audio_ids uuid[] not null default '{}',
  excluded_ids text[] not null default '{}',
  primary key (review_id, source_review_id),
  check (review_id <> source_review_id)
);
create index resume_review_quotes_source on csc.resume_review_quotes (source_review_id);
alter table csc.resume_review_quotes enable row level security;
revoke all on csc.resume_review_quotes from public, anon, authenticated;
