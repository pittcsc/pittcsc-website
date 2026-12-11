alter table csc.events
  add column food text not null default '' check (char_length(food) <= 500),
  add column speakers text not null default '' check (char_length(speakers) <= 500),
  add column draft_semester date,
  add column draft_week date,
  add column draft_date date,
  add constraint event_draft_placement check (
    (draft_semester is null and draft_week is null and draft_date is null)
    or (
      status = 'draft' and starts_at is null and ends_at is null
      and draft_semester is not null
      and extract(day from draft_semester) = 1
      and extract(month from draft_semester) in (1, 7)
      and (draft_week is null or (
        draft_week >= draft_semester and draft_week < draft_semester + interval '6 months'
        and (draft_week = draft_semester or extract(isodow from draft_week) = 1)
      ))
      and (draft_date is null or (
        draft_week is null and draft_date >= draft_semester
        and draft_date < draft_semester + interval '6 months'
      ))
    )
  );
