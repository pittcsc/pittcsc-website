-- Turning profile sharing off invalidates the URL, including after opting in again.
create function csc.revoke_resume_review_links() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update csc.resume_reviews
  set share_token = null, share_permission = 'none'
  where candidate_user_id = new.auth_user_id and share_token is not null;
  return new;
end;
$$;

create trigger revoke_resume_review_links
after update of details_shared on csc.profiles
for each row when (old.details_shared and not new.details_shared)
execute function csc.revoke_resume_review_links();

update csc.resume_reviews r
set share_token = null, share_permission = 'none'
from csc.profiles p
where p.auth_user_id = r.candidate_user_id and r.share_token is not null
  and (not p.details_shared or r.resume_asset_id is distinct from p.resume_asset_id
    or r.share_permission = 'none');
