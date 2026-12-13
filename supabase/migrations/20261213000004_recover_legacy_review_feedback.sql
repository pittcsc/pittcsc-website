-- A legacy empty shell can still have recoverable feedback. Only recover an
-- edit recorded against the still-current PDF after any older archive.
with recoverable as (
  select distinct on (r.id) r.id, snapshot.resume_asset_id, snapshot.annotations_json
  from csc.resume_reviews r
  join csc.profiles p on p.auth_user_id = r.candidate_user_id
  join csc.resume_review_revisions snapshot
    on snapshot.review_id = r.id and snapshot.resume_asset_id = p.resume_asset_id
  where r.review_day is null
    and not exists (select 1 from csc.visible_resume_reviews visible where visible.id = r.id)
    and snapshot.version > coalesce((
      select max(a.version) from csc.resume_review_archives a where a.review_id = r.id
    ), 0)
    and (
      jsonb_path_exists(snapshot.annotations_json, '$.comments[*] ? (@.body like_regex "\\S" || @.rewrite.suggested like_regex "\\S")')
      or jsonb_path_exists(snapshot.annotations_json, '$.strokes[*] ? (@.type() == "object")')
      or jsonb_path_exists(snapshot.annotations_json, '$.scanPins[*] ? (@.type() == "object")')
      or jsonb_path_exists(snapshot.annotations_json, '$.scanFlags[*] ? (@.type() == "object")')
    )
  order by r.id, snapshot.version desc
)
update csc.resume_reviews r
set resume_asset_id = recoverable.resume_asset_id,
    annotations_json = recoverable.annotations_json
from recoverable where recoverable.id = r.id;
