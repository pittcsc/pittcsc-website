-- Scope review revision snapshots to the resume PDF asset they were created for.
alter table csc.resume_review_revisions
  add column if not exists resume_asset_id uuid references csc.profile_assets(id) on delete set null;
