create extension if not exists pg_trgm with schema extensions;

create function csc.company_name_key(value text) returns text
language sql immutable strict set search_path = ''
as $$
  select lower(btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g')));
$$;

create table csc.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 160),
  logo_key text
);

-- Canonical names and aliases share one namespace.
create table csc.company_names (
  name_key text primary key check (char_length(name_key) between 1 and 160),
  company_id uuid not null references csc.companies (id) on delete cascade
);

create index company_names_company_id_idx on csc.company_names (company_id);
alter table csc.companies enable row level security;
alter table csc.company_names enable row level security;
revoke all on csc.companies, csc.company_names from public, anon, authenticated;

with seeded as (
  insert into csc.companies (name, logo_key) values
    ('Susquehanna International Group', 'susquehanna'),
    ('Google', 'google'),
    ('Amazon', 'amazon'),
    ('Apple', 'apple'),
    ('Microsoft', 'microsoft'),
    ('Meta', 'meta'),
    ('PNC', 'pnc'),
    ('BNY', 'bny'),
    ('Roblox', 'roblox'),
    ('SAP', 'sap'),
    ('CGI', 'cgi'),
    ('Datadog', null),
    ('Duolingo', null),
    ('Bloomberg', null),
    ('Capital One', null),
    ('Jane Street', null),
    ('Citadel', null),
    ('Citadel Securities', null),
    ('NVIDIA', null),
    ('Uber', null),
    ('Salesforce', null),
    ('Deloitte', null),
    ('Eaton', null),
    ('UPMC', null),
    ('Wesco', null)
  returning id, name
), aliases(company, name) as (
  values
    ('Susquehanna International Group', 'SIG'),
    ('Susquehanna International Group', 'S.I.G.'),
    ('Susquehanna International Group', 'Susquehanna'),
    ('Susquehanna International Group', 'Susquehanna International Group, LLP'),
    ('Susquehanna International Group', 'Susquehanna International Group LLP'),
    ('Google', 'Google LLC'),
    ('Amazon', 'Amazon.com'),
    ('Apple', 'Apple Inc.'),
    ('Microsoft', 'Microsoft Corporation'),
    ('Meta', 'Meta Platforms'),
    ('Meta', 'Facebook'),
    ('PNC', 'PNC Bank'),
    ('PNC', 'PNC Financial Services'),
    ('BNY', 'BNY Mellon'),
    ('BNY', 'Bank of New York Mellon'),
    ('Capital One', 'CapitalOne'),
    ('NVIDIA', 'NVIDIA Corporation')
)
insert into csc.company_names (company_id, name_key)
select id, csc.company_name_key(name) from seeded
union all
select seeded.id, csc.company_name_key(aliases.name)
from aliases join seeded on seeded.name = aliases.company;

alter table csc.profiles add column current_company_id uuid references csc.companies (id);
create index profiles_current_company_id_idx on csc.profiles (current_company_id)
  where details_shared;

-- Only confidently resolved names are linked. Legacy text stays available for
-- the existing profile display and text searches, under their sharing checks.
update csc.profiles p set current_company_id = n.company_id
from csc.company_names n where n.name_key = csc.company_name_key(p.current_company);
