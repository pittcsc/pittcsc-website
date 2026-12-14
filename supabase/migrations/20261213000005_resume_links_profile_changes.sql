-- The existing profile guard can clear sharing during a profile or status
-- update, even if details_shared was not in the original SET list.
create or replace trigger revoke_resume_review_links
after update on csc.profiles
for each row when (old.details_shared and not new.details_shared)
execute function csc.revoke_resume_review_links();
