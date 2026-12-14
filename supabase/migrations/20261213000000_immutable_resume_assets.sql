-- Avatars are replaceable; a reviewed resume PDF keeps its own asset ID.
alter table csc.profile_assets drop constraint profile_assets_auth_user_id_kind_key;
create unique index profile_assets_one_avatar
  on csc.profile_assets (auth_user_id) where kind = 'avatar';
create index profile_assets_owner_kind on csc.profile_assets (auth_user_id, kind);
create index resume_reviews_asset on csc.resume_reviews (resume_asset_id);

-- Keep legacy rows that own archives, but do not present empty live shells as reviews.
create view csc.visible_resume_reviews as
select r.* from csc.resume_reviews r
where jsonb_path_exists(r.annotations_json, '$.comments[*] ? (@.body like_regex "\\S" || @.rewrite.suggested like_regex "\\S")')
   or jsonb_path_exists(r.annotations_json, '$.strokes[*] ? (@.type() == "object")')
   or jsonb_path_exists(r.annotations_json, '$.scanPins[*] ? (@.type() == "object")')
   or jsonb_path_exists(r.annotations_json, '$.scanFlags[*] ? (@.type() == "object")')
   or exists (select 1 from csc.resume_review_audio a where a.review_id = r.id);

revoke all on csc.visible_resume_reviews from public, anon, authenticated;

update csc.resume_reviews r set resume_asset_id = null, share_token = null, share_permission = 'none'
where not exists (select 1 from csc.visible_resume_reviews v where v.id = r.id);
