create table csc.guest_attendance (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references csc.events(id),
  first_name text not null check (char_length(first_name) between 1 and 100),
  last_name text not null check (char_length(last_name) between 1 and 100),
  graduation_year integer not null check (graduation_year between 1900 and 2100),
  email text not null check (email = lower(email) and char_length(email) <= 254
    and email ~ '^[^@[:space:]]+@pitt\.edu$'),
  checked_in_at timestamptz not null default now(),
  unique (event_id, email)
);

revoke all on csc.guest_attendance from public, anon, authenticated;
alter table csc.guest_attendance enable row level security;

-- The staff event outputs share one roster. An account alone does not
-- supersede a guest; only a verified check-in to the same event does.
create view csc.event_attendees with (security_invoker = true) as
select a.event_id, a.auth_user_id as id,
  concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name) as name,
  coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), p.preferred_name, '') as budget_name,
  coalesce(u.email, '') as email, a.checked_in_at,
  false as guest, null::integer as graduation_year
from csc.attendance a
join csc.profiles p on p.auth_user_id = a.auth_user_id
join auth.users u on u.id = a.auth_user_id
union all
select g.event_id, g.id, concat_ws(' ', g.first_name, g.last_name),
  concat_ws(' ', g.first_name, g.last_name), g.email, g.checked_in_at,
  true, g.graduation_year
from csc.guest_attendance g
where not exists (
  select 1 from csc.attendance a
  join auth.users u on u.id = a.auth_user_id
  where a.event_id = g.event_id and lower(btrim(u.email)) = g.email
);

revoke all on csc.event_attendees from public, anon, authenticated;
