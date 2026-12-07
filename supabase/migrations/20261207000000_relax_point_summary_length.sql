-- Keep legacy claims without summaries; new submissions require a note in Go.
alter table csc.point_claims
  drop constraint point_claims_summary_check,
  add constraint point_claims_summary_check check (char_length(summary) between 1 and 500);
