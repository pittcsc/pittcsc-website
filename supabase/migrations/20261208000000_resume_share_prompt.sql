-- One-time invitation to share a resume for review. Only accounts that exist
-- when this migration runs get it: they joined before the resume review tool
-- and may not know it exists. Accounts created later keep the default 'none'.

alter table csc.profiles
  add column resume_share_prompt text not null default 'none'
    check (resume_share_prompt in ('none', 'pending', 'dismissed', 'shared'));

update csc.profiles set resume_share_prompt = 'pending';
