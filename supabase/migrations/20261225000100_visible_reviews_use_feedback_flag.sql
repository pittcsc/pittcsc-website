-- Kept apart from the column change: one transaction that locks the table and then
-- the view can deadlock with readers, which lock the view first.
create or replace view csc.visible_resume_reviews as
select r.* from csc.resume_reviews r
where r.has_annotations
   or exists (select 1 from csc.resume_review_audio a where a.review_id = r.id);
