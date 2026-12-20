-- A missing description is stored as NULL. Limit only the text a member supplies.
alter table csc.point_claims
  drop constraint point_claims_summary_check,
  add constraint point_claims_summary_check
    check (summary is null or char_length(summary) between 1 and 10000);
