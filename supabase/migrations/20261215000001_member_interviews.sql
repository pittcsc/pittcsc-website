create table csc.member_interviews (
  auth_user_id uuid not null references csc.profiles (auth_user_id) on delete cascade,
  company_id uuid not null references csc.companies (id),
  primary key (auth_user_id, company_id)
);

create index member_interviews_company_idx on csc.member_interviews (company_id, auth_user_id);
alter table csc.member_interviews enable row level security;
revoke all on csc.member_interviews from public, anon, authenticated;
