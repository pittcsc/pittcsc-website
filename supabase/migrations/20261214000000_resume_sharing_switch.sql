-- A member can take a resume off review without hiding the rest of the profile.
-- The default keeps every resume that is open for review today open.
alter table csc.profiles add column resume_shared boolean not null default true;

-- A resume is open only while both choices are on, so withdrawing either one
-- must invalidate the review links.
create or replace trigger revoke_resume_review_links
after update on csc.profiles
for each row when (
  old.details_shared and old.resume_shared
  and not (new.details_shared and new.resume_shared)
)
execute function csc.revoke_resume_review_links();
