-- Adversarial fixtures for scripts/perf/equiv.sh. Small, tie-heavy, and full of
-- states a query rewrite is likely to get wrong. Users 1-29 are named cases (see
-- viewers in cmd/perfbench/equiv.go); the rest mix the same states by hash.
-- Relative times stay a day or more away from every window the API uses.
\set members 300

create function pg_temp.uid(kind text, n bigint) returns uuid language sql immutable as
$$ select md5('equiv:' || kind || ':' || n)::uuid $$;
-- Independent pseudo-random number in [0, modulus) for one attribute of one row.
create function pg_temp.pick(attribute text, n bigint, modulus int) returns int language sql immutable as
$$ select ('x' || substr(md5(attribute || ':' || n), 1, 7))::bit(28)::int % modulus $$;

insert into auth.users (id, aud, role, email, email_confirmed_at, banned_until, deleted_at, is_anonymous, created_at, updated_at)
select pg_temp.uid('user', n), 'authenticated', 'authenticated', 'equiv' || n || '@pitt.edu',
  case when not (n = 12 or (n > 29 and state = 4)) then now() - interval '90 days' end,
  case when n = 9 or (n > 29 and state = 1) then now() + interval '90 days'
    when n = 10 or (n > 29 and state = 2) then now() - interval '9 days' end,
  case when n = 11 or (n > 29 and state = 3) then now() - interval '9 days' end,
  n = 13 or (n > 29 and state = 5), now() - interval '99 days', now() - interval '99 days'
from (select n, pg_temp.pick('state', n, 24) as state from generate_series(1, :members) n) s;

insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
select pg_temp.uid('session', n), pg_temp.uid('user', n), now(), now(),
  case n when 14 then now() - interval '9 days' when 15 then now() + interval '90 days' end
from generate_series(1, :members) n where n <> 16;

-- Impossible-through-the-app states (shared but suspended or incomplete) are kept
-- on purpose, so skip the triggers that would clean them up. That also skips the
-- default member role, which is added below for most members.
set session_replication_role = replica;

insert into csc.point_categories (code, label, points, active) values
  ('legacy', 'Legacy activity', 7, false), ('dead', 'Never used', 3, false);
insert into csc.companies (id, name) values
  (pg_temp.uid('company', 1), 'Équipe Zürich'), (pg_temp.uid('company', 2), 'équipe zürich labs'), (pg_temp.uid('company', 3), '100%_Real');
insert into csc.company_names (name_key, company_id) values
  (csc.company_name_key('Équipe Zürich'), pg_temp.uid('company', 1)), ('ez alias', pg_temp.uid('company', 1)),
  (csc.company_name_key('équipe zürich labs'), pg_temp.uid('company', 2)), ('100%_real', pg_temp.uid('company', 3));

insert into csc.profiles (id, auth_user_id, first_name, last_name, preferred_name, graduation_year, majors, account_status,
  details_shared, resume_shared, points_leaderboard_shared, current_company, current_company_id, job_title, location, bio,
  linkedin_username, github_username, contact_email, offers_coffee, offers_referrals, resume_share_prompt, created_at, updated_at)
select pg_temp.uid('profile', n), pg_temp.uid('user', n),
  case when n in (2, 6) or (n > 29 and gap = 0) then null
    else (array['Ana','ana','ANA','Ána','Zoë','Łukasz','李','محمد','O''Brien','José','Jose','Émile','%_\','Sam'])[1 + pg_temp.pick('first', n, 14)] end,
  case when n > 29 and gap = 1 then null
    else (array['Li','li','Smith','Müller','Muller','ßtraße','Núñez','🙂'])[1 + pg_temp.pick('last', n, 8)] end,
  case pg_temp.pick('preferred', n, 6) when 0 then 'Ana' when 1 then 'ánA' when 2 then '李' end,
  case when n > 29 and gap = 2 then null when n = 18 then 2099 when n = 17 then 2020 else 2021 + pg_temp.pick('year', n, 10) end,
  case when n > 29 and gap = 3 then '{}'::text[] else (array['{Computer Science}','{Computer Science,Mathematics}','{Física}','{"Data, Science",IS}'])[1 + pg_temp.pick('major', n, 4)]::text[] end,
  case when n = 8 or (n > 29 and pg_temp.pick('state', n, 24) = 0) then 'suspended' else 'active' end,
  case when n = 4 then false when n < 30 then true else pg_temp.pick('shared', n, 4) > 0 end,
  case when n = 5 then false when n < 30 then true else pg_temp.pick('resumeshared', n, 4) > 0 end,
  n = 1 or pg_temp.pick('board', n, 5) > 0,
  case company when 0 then 'google' when 1 then 'Google ' when 2 then 'GOOGLE   Cloud' when 3 then 'Équipe  zürich' when 4 then 'Stealth 100%_' when 5 then 'Old name' when 6 then 'EZ Alias' end,
  case company when 5 then (select id from csc.companies where name = 'Google') when 7 then pg_temp.uid('company', 1) when 8 then pg_temp.uid('company', 2) when 9 then pg_temp.uid('company', 3) end,
  case pg_temp.pick('job', n, 3) when 0 then 'Google Résumé Reviewer' when 1 then 'SWE' end, 'Pittsburgh',
  case pg_temp.pick('bio', n, 3) when 0 then E'Line one\nline <two> & "ana"' when 1 then 'Loves Computer Science at google' end,
  case when pg_temp.pick('linkedin', n, 2) = 0 then 'equiv-' || n end, 'equiv-' || n,
  case pg_temp.pick('contact', n, 4) when 0 then 'EQUIV' || n || '@Pitt.edu' when 1 then 'contact' || n || '@example.com' when 2 then 'equiv' || n || '@pitt.edu' end,
  pg_temp.pick('coffee', n, 2) = 0, pg_temp.pick('referral', n, 2) = 0,
  (array['none','pending','dismissed','shared'])[1 + pg_temp.pick('prompt', n, 4)], now() - interval '80 days', now() - interval '40 days'
from (select n, pg_temp.pick('gap', n, 30) as gap, pg_temp.pick('company', n, 14) as company from generate_series(1, :members) n) s
where n <> 7;

insert into csc.user_roles (auth_user_id, role)
select auth_user_id, 'member' from csc.profiles where auth_user_id <> pg_temp.uid('user', 20)
union all select pg_temp.uid('user', n), 'staff' from unnest(array[1, 2, 8, 9]) n
union all select pg_temp.uid('user', n), 'alumni' from generate_series(1, :members) n where n in (17, 18) or (n > 29 and pg_temp.pick('alumni', n, 3) = 0)
union all select pg_temp.uid('user', n), 'foundry' from unnest(array[17, 23, 40]) n;
insert into csc.foundry_grants (auth_user_id, granted_at, expires_at, revoked_at)
select pg_temp.uid('user', n), at, at + interval '720 hours', revoked
from (values (19, now() - interval '9 days', null), (20, now() - interval '39 days', null), (21, now() - interval '9 days', now() - interval '8 days')) g(n, at, revoked);
insert into csc.member_interviews (auth_user_id, company_id)
select pg_temp.uid('user', n), c.id from generate_series(1, :members) n
cross join lateral (values (pg_temp.uid('company', 1)), (pg_temp.uid('company', 3)), ((select id from csc.companies where name = 'Google'))) c(id)
where n <> 7 and pg_temp.pick('interview' || c.id, n, 3) = 0;

insert into csc.profile_assets (id, auth_user_id, kind, media_type, bytes, updated_at)
select pg_temp.uid('avatar', n), pg_temp.uid('user', n), 'avatar', (array['image/png','image/jpeg','image/webp'])[1 + n % 3], convert_to('avatar ' || n, 'UTF8'), now() - interval '20 days'
from generate_series(1, :members) n where n <> 7 and pg_temp.pick('avatar', n, 2) = 0
union all
select pg_temp.uid('resume', n), pg_temp.uid('user', n), 'resume', 'application/pdf', convert_to('%PDF current ' || n, 'UTF8'), now() - (2 + n % 4) * interval '1 day'
from generate_series(1, :members) n where n not in (7, 24)
union all
select pg_temp.uid('oldresume', n), pg_temp.uid('user', n), 'resume', 'application/pdf', convert_to('%PDF old ' || n, 'UTF8'), now() - interval '50 days'
from generate_series(1, :members) n where n <> 7;
update csc.profiles p set avatar_asset_id = a.id from csc.profile_assets a where a.auth_user_id = p.auth_user_id and a.kind = 'avatar';
-- One member in six has only former resumes.
update csc.profiles p set resume_asset_id = pg_temp.uid('resume', n) from generate_series(1, :members) n
where p.auth_user_id = pg_temp.uid('user', n) and n not in (7, 24) and (n < 30 or pg_temp.pick('current', n, 6) > 0);

-- Every shape that decides whether visible_resume_reviews shows a review, plus
-- legacy malformed lists that jsonpath (lax mode) and jsonb_typeof treat differently.
create temp table shape (k serial, body jsonb);
insert into shape (body) values
  ('{}'), ('{"comments":[]}'), ('{"comments":[],"strokes":[],"scanPins":[],"scanFlags":[]}'),
  ('{"comments":[{"id":"a","body":"   "}]}'), (E'{"comments":[{"id":"a","body":"\\n\\t "}]}'), (E'{"comments":[{"id":"a","body":"\\u00a0"}]}'),
  ('{"comments":[{"id":"a","body":"Real 李","resolved":false},{"id":"b","body":"x","resolved":true},{"id":"c","body":"y","resolved":"true"},{"id":"d","body":"z","resolved":"TRUE"},{"id":"e","body":"w","resolved":null}]}'),
  ('{"comments":[{"id":"a","body":"","rewrite":{"suggested":"Better"}}]}'), ('{"comments":[{"id":"a","body":"","rewrite":{"suggested":"  "}}]}'),
  ('{"comments":[{"id":"a","body":""},{"id":"b","body":"second only","resolved":true}]}'),
  ('{"comments":{"id":"a","body":"object, not list"}}'), ('{"comments":[[{"id":"a","body":"nested"}]]}'), ('{"comments":[{"id":"a","body":["in list"]}]}'),
  ('{"comments":[{"id":"a","body":42}]}'), ('{"comments":"text"}'), ('{"comments":null,"strokes":null}'),
  ('{"strokes":[{"id":"s1","points":[[1,2]]}]}'), ('{"strokes":[1,"two",null]}'), ('{"strokes":[[{"id":"s"}]]}'), ('{"strokes":{"id":"object"}}'),
  ('{"scanPins":[{"id":"p"}]}'), ('{"scanPins":["p"]}'), ('{"scanFlags":[{"id":"f"}]}'), ('{"scanFlags":{"id":"f"}}'),
  ('[]'), ('[{"comments":[{"id":"a","body":"root list"}]}]'), ('null'),
  ('{"comments":[{"id":"a","body":"<b>&</b> \"quoted\"","resolved":false,"authorId":"nobody"}],"strokes":[{"id":"s1"},{"id":"s2"}],"extra":{"z":1,"a":2}}');

insert into csc.resume_reviews (id, candidate_user_id, resume_asset_id, title, created_by, created_by_name, review_day, version, updated_at, created_at,
  annotations_json, share_permission, share_token, omitted_quote_ids)
select pg_temp.uid('review' || r, n), pg_temp.uid('user', n),
  -- Reviews of the current resume, a former one, and a removed one.
  case when mix < 7 then pg_temp.uid(case when n = 24 then 'oldresume' else 'resume' end, n) when mix < 9 then pg_temp.uid('oldresume', n) end,
  'Review ' || r, case when pg_temp.pick('author' || r, n, 9) > 0 then pg_temp.uid('user', author) end, 'Reviewer ' || author,
  case when mix % 2 = 0 then date '2026-01-01' + r end, 1 + r,
  now() - (2 + pg_temp.pick('updated' || r, n, 3)) * interval '1 day', now() - interval '30 days' + (n * 10 + r) * interval '1 second',
  (select body from shape where k = 1 + pg_temp.pick('shape' || r, n, (select count(*)::int from shape))),
  (array['none','view','comment'])[1 + (n + r) % 3], case when (n + r) % 3 > 0 or n % 7 = 0 then 'token-' || n || '-' || r end,
  case when pg_temp.pick('omit' || r, n, 5) = 0 then array['a', 's1'] else '{}'::text[] end
from generate_series(1, :members) n, generate_series(1, 5) r,
  lateral (select pg_temp.pick('mix' || r, n, 10) as mix, (array[1, 3, 3, 3, 5, 17, 22, 8, 11])[1 + pg_temp.pick('who' || r, n, 9)] as author) m
where n <> 7 and r <= pg_temp.pick('reviews', n, 6);

insert into csc.resume_review_audio (id, review_id, comment_id, author_user_id, author_name, media_type, bytes, duration_ms, created_at)
select pg_temp.uid('audio' || a || r.id, 1), r.id, case a when 1 then 'a' else 'voice-' || a end, r.created_by, 'Voice', 'audio/webm', convert_to('audio' || r.id, 'UTF8'), 1000 * a, now() - interval '3 days'
from csc.resume_reviews r, generate_series(1, 2) a where pg_temp.pick('audio' || a || r.id, 1, 5) = 0;
insert into csc.resume_review_quotes (review_id, source_review_id, annotations_json, audio_ids, excluded_ids)
select t.id, s.id, s.annotations_json, array(select a.id from csc.resume_review_audio a where a.review_id = s.id),
  case when pg_temp.pick('excluded' || t.id, 1, 2) = 0 then array['b', 'voice-2'] else '{}'::text[] end
from csc.resume_reviews t join csc.resume_reviews s on s.candidate_user_id = t.candidate_user_id and s.resume_asset_id = t.resume_asset_id
  and s.created_at < t.created_at and jsonb_typeof(s.annotations_json) = 'object'
where pg_temp.pick('quote' || t.id || s.id, 1, 3) = 0;
insert into csc.resume_review_archives (id, review_id, candidate_user_id, resume_sha256, resume_bytes, annotations_json, version, archived_at)
select pg_temp.uid('archive' || a || r.id, 1), r.id, r.candidate_user_id, 'sha', convert_to('%PDF archive', 'UTF8'), r.annotations_json, a,
  -- Shared archive times: the directory counts distinct moments, not rows.
  now() - (20 + pg_temp.pick('archived' || a, ('x' || substr(md5(r.id::text), 1, 6))::bit(24)::int, 2)) * interval '1 day'
from csc.resume_reviews r, generate_series(1, 2) a where pg_temp.pick('archive' || a || r.id, 1, 6) = 0;
insert into csc.resume_review_revisions (id, review_id, resume_asset_id, version, editor_user_id, editor_name, summary, annotations_json, created_at)
select pg_temp.uid('revision' || v || r.id, 1), r.id, case when v = 2 and pg_temp.pick('revasset' || r.id, 1, 3) = 0 then null else r.resume_asset_id end, v,
  r.created_by, 'Editor', 'Edit ' || v, r.annotations_json, now() - interval '10 days' + v * interval '1 minute'
from csc.resume_reviews r, generate_series(1, 6) v where v <= r.version;
insert into csc.resume_review_chat_messages (id, candidate_user_id, author_user_id, author_name, body, comment_id, comment_excerpt, created_at)
select pg_temp.uid('chat', c * 1000 + m), pg_temp.uid('user', c), pg_temp.uid('user', 1 + (c + m) % 25), 'Stored name', 'Message ' || m || ' 李',
  case when m % 3 = 0 then 'a' end, case when m % 3 = 0 then 'excerpt' else '' end, now() - interval '5 days' + (m / 3) * interval '1 minute'
from unnest(array[1, 3, 4, 5, 8, 24, 30]) c, generate_series(1, 205) m where (c = 3 or m <= 5) and 1 + (c + m) % 25 <> 7;

-- Points tie on totals, award times, and names; edge ages straddle 7 and 30 days.
insert into csc.point_claims (id, auth_user_id, category_code, url, normalized_url, points_awarded, status, status_reason, awarded_at, changed_at, summary)
select pg_temp.uid('claim' || c, n), pg_temp.uid('user', n), (array['leetcode','paper','project','legacy'])[1 + pg_temp.pick('category' || c, n, 4)],
  'https://example.com/' || n || '/' || c, 'https://example.com/' || n || '/' || c, 10 * (1 + pg_temp.pick('points' || c, n, 2)), status,
  case when status = 'revoked' then 'Reason <&>' end,
  now() - (array[1, 6, 8, 28, 32, 100])[1 + pg_temp.pick('age' || c, n, 6)] * interval '1 day', now() - interval '1 day', case when c % 2 = 0 then E'Résumé\n```go\nx<y\n```' end
from generate_series(1, :members) n, generate_series(1, 45) c,
  lateral (select case when n = 26 then 'withdrawn' else (array['awarded','awarded','awarded','awarded','withdrawn','revoked'])[1 + pg_temp.pick('status' || c, n, 6)] end as status) s
where n not in (7, 22, 23, 25) and c <= case when n in (3, 26) then 45 else pg_temp.pick('claims', n, 6) end;
insert into csc.point_claims (id, auth_user_id, category_code, url, normalized_url, points_awarded, awarded_at, changed_at)
select pg_temp.uid('exact' || c, n), pg_temp.uid('user', n), 'leetcode', 'https://example.com/e' || c, 'https://example.com/e' || c, 10, now() - interval '3 days', now() - interval '3 days'
from (values (22, 5), (23, 4)) v(n, claims), generate_series(1, claims) c;
insert into csc.point_claim_links (auth_user_id, normalized_url, claim_id) select auth_user_id, normalized_url, id from csc.point_claims;

insert into csc.events (id, title, location, description, starts_at, ends_at, status, created_by, created_at, updated_at, calendar_id, calendar_event_id, sync_status, foundry_event)
select pg_temp.uid('event', n), (array['Talk','talk','Résumé night','100%_ social'])[1 + n % 4], 'Sennott', 'Bring <ID> & friends', at,
  at + case when n = 1 then interval '9 days' else interval '1 hour' end,
  case when n % 7 = 0 then 'cancelled' else 'active' end, pg_temp.uid('user', 1), now() - interval '99 days', now() - (n % 5 + 1) * interval '1 day', 'perf', 'equiv' || n, 'synced', n % 3 = 0
from generate_series(1, 70) n, lateral (select case
  when n = 1 then now() - interval '4 days'
  -- Academic years start on 1 August, semesters on 1 January and 1 July, all in New York.
  when n between 2 and 9 then ((array['2026-08-01 00:00','2026-07-31 23:59:59','2026-07-01 00:00','2026-06-30 23:59:59','2026-01-01 00:00','2025-12-31 23:30','2025-08-01 00:00','2025-07-31 23:59:59'])[n - 1])::timestamp at time zone 'America/New_York'
  when n < 14 then now() + interval '3 days' + (n / 3) * interval '1 hour'
  else now() - (n / 2) * interval '6 days' end as at) t;
insert into csc.events (id, title, location, status, created_by, created_at, updated_at, calendar_id, calendar_event_id, sync_status, starts_at, ends_at, draft_semester, draft_date)
values (pg_temp.uid('draft', 1), 'Draft', '', 'draft', pg_temp.uid('user', 1), now() - interval '9 days', now() - interval '9 days', 'perf', 'draft1', 'not_published', null, null, null, null),
  (pg_temp.uid('draft', 2), 'Draft', '', 'draft', pg_temp.uid('user', 1), now() - interval '9 days', now() - interval '9 days', 'perf', 'draft2', 'not_published', null, null, '2026-07-01', '2026-10-05'),
  (pg_temp.uid('draft', 3), 'Draft', '', 'draft', pg_temp.uid('user', 1), now() - interval '9 days', now() - interval '9 days', 'perf', 'draft3', 'not_published', null, '2026-09-01', null, null),
  (pg_temp.uid('draft', 4), 'Draft', '', 'draft', pg_temp.uid('user', 1), now() - interval '9 days', now() - interval '9 days', 'perf', 'draft4', 'not_published', '2026-01-01 05:00Z', null, null, null);
insert into csc.attendance (event_id, auth_user_id, checked_in_at)
select pg_temp.uid('event', e), pg_temp.uid('user', n), now() - interval '3 days' + (n / 4) * interval '1 minute'
from generate_series(1, 70) e, generate_series(1, :members) n
where n <> 7 and (e = 1 or (e % 11 <> 0 and pg_temp.pick('attended' || e, n, 12) = 0));
insert into csc.guest_attendance (id, event_id, first_name, last_name, graduation_year, email, checked_in_at)
select pg_temp.uid('guest' || e, n), pg_temp.uid('event', e), 'Guest', 'Li', 2027, case when n < 4 then 'equiv' || n || '@pitt.edu' else 'guest' || n || '@pitt.edu' end, now() - interval '3 days' + (n / 2) * interval '1 minute'
from unnest(array[1, 2, 11]) e, generate_series(1, 9) n;
insert into csc.event_audit (event_id, actor_user_id, action, snapshot, created_at)
select pg_temp.uid('event', 1), pg_temp.uid('user', case when n % 2 = 0 then 1 else 11 end), 'updated', jsonb_build_object('title', 'v' || n), now() - interval '4 days' from generate_series(1, 60) n;

reset session_replication_role;
analyze;
