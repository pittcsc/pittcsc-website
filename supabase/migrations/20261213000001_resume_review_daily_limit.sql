-- Legacy created_at may be the time an empty editor was opened. Only reviews
-- saved under the new rules have an authoritative first-feedback date.
alter table csc.resume_reviews add column review_day date;
create unique index resume_reviews_one_per_day
  on csc.resume_reviews (resume_asset_id, created_by, review_day)
  where review_day is not null;

create or replace view csc.visible_resume_reviews as
select r.* from csc.resume_reviews r
where jsonb_path_exists(r.annotations_json, '$.comments[*] ? (@.body like_regex "\\S" || @.rewrite.suggested like_regex "\\S")')
   or jsonb_path_exists(r.annotations_json, '$.strokes[*] ? (@.type() == "object")')
   or jsonb_path_exists(r.annotations_json, '$.scanPins[*] ? (@.type() == "object")')
   or jsonb_path_exists(r.annotations_json, '$.scanFlags[*] ? (@.type() == "object")')
   or exists (select 1 from csc.resume_review_audio a where a.review_id = r.id);
