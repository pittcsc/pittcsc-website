-- The directory checks every shared resume's reviews for visible feedback.
-- Decide that once per write so reads do not decompress each annotation document.
alter table csc.resume_reviews add column has_annotations boolean not null generated always as (
  jsonb_path_exists(annotations_json, '$.comments[*] ? (@.body like_regex "\\S" || @.rewrite.suggested like_regex "\\S")')
  or jsonb_path_exists(annotations_json, '$.strokes[*] ? (@.type() == "object")')
  or jsonb_path_exists(annotations_json, '$.scanPins[*] ? (@.type() == "object")')
  or jsonb_path_exists(annotations_json, '$.scanFlags[*] ? (@.type() == "object")')
) stored;
