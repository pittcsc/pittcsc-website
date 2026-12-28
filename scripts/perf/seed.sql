-- Synthetic benchmark data only. :members scales every table; 800 matches the
-- club's published size. Deterministic (setseed + md5 ids) so runs compare.
select setseed(0.42);

create function pg_temp.uid(kind text, n bigint) returns uuid language sql immutable as
$$ select md5(kind || ':' || n)::uuid $$;

insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at, is_anonymous)
select pg_temp.uid('user', n), 'authenticated', 'authenticated', 'perf' || n || '@pitt.edu', now(), now(), now(), false
from generate_series(1, :members) n;

insert into auth.sessions (id, user_id, created_at, updated_at)
select pg_temp.uid('session', n), pg_temp.uid('user', n), now(), now()
from generate_series(1, :members) n;

insert into csc.profiles (auth_user_id, first_name, last_name, preferred_name, graduation_year, majors,
  details_shared, points_leaderboard_shared, resume_shared, current_company, current_company_id, job_title,
  location, bio, linkedin_username, github_username, contact_email, resume_share_prompt)
select pg_temp.uid('user', n),
  (array['Alex','Sam','Jordan','Taylor','Casey','Riley','Morgan','Jamie','Avery','Quinn'])[1 + n % 10],
  'Perfson' || lpad((n * 7919 % 100000)::text, 5, '0'),
  case when n % 9 = 0 then 'Nick' || n end,
  2023 + n % 8,
  case when n % 3 = 0 then array['Computer Science', 'Mathematics'] else array['Computer Science'] end,
  n % 10 < 7, true, n % 10 < 7,
  case when n / 2 % 2 = 0 then c.name end, case when n / 2 % 2 = 0 then c.id end,
  case when n / 2 % 2 = 0 then 'Software Engineer Intern' end, 'Pittsburgh, PA',
  repeat('Interested in systems, databases and distributed computing. ', 1 + n % 5),
  'perf-linkedin-' || n, 'perf-' || n, 'perf' || n || '@example.com', 'none'
from generate_series(1, :members) n
join lateral (select id, name from csc.companies order by md5(id::text) offset n % (select count(*) from csc.companies) limit 1) c on true;

insert into csc.user_roles (auth_user_id, role)
select pg_temp.uid('user', n), 'staff' from generate_series(1, 12) n on conflict do nothing;
insert into csc.user_roles (auth_user_id, role)
select auth_user_id, 'alumni' from csc.profiles where graduation_year <= 2026 and random() < 0.6 on conflict do nothing;

-- Incompressible payloads near real sizes: 60 KB avatars, 150 KB PDFs.
create function pg_temp.blob(kb integer, salt bigint) returns bytea language sql volatile as
$$ select decode(string_agg(md5(salt::text || ':' || i), ''), 'hex') from generate_series(1, kb * 64) i $$;
insert into csc.profile_assets (id, auth_user_id, kind, media_type, bytes)
select pg_temp.uid('avatar', n), pg_temp.uid('user', n), 'avatar', 'image/png', pg_temp.blob(60, n)
from generate_series(1, :members) n where n % 5 < 3;
insert into csc.profile_assets (id, auth_user_id, kind, media_type, bytes, updated_at)
select pg_temp.uid('resume', n), pg_temp.uid('user', n), 'resume', 'application/pdf', pg_temp.blob(150, n), now() - n * interval '1 hour'
from generate_series(1, :members) n where n % 2 = 1;
update csc.profiles p set avatar_asset_id = a.id from csc.profile_assets a where a.auth_user_id = p.auth_user_id and a.kind = 'avatar';
update csc.profiles p set resume_asset_id = a.id from csc.profile_assets a where a.auth_user_id = p.auth_user_id and a.kind = 'resume';

-- Up to three reviews per resume, each with comments and freehand strokes. Staff
-- write about half of them, so a reviewer's own list is not empty.
create function pg_temp.reviewer(n bigint, r bigint, members bigint) returns bigint language sql immutable as
$$ select case when n / 8 % 2 = 0 then 1 + (n / 2 + r * 5) % 12 else 1 + (n + r * 13) % members end $$;
insert into csc.resume_reviews (id, candidate_user_id, resume_asset_id, title, created_by, created_by_name, review_day, version, updated_at, annotations_json)
select pg_temp.uid('review' || r, n), pg_temp.uid('user', n), pg_temp.uid('resume', n), 'Review', pg_temp.uid('user', pg_temp.reviewer(n, r, :members)), 'Perf reviewer',
  current_date - r, 3, now() - (n * r) * interval '37 minutes',
  jsonb_build_object(
    'comments', (select jsonb_agg(jsonb_build_object('id', 'c' || n || '-' || r || '-' || k, 'body', 'Quantify the impact of this bullet with a number. ' || md5(n || '-' || r || '-' || k), 'resolved', k % 3 = 0, 'page', 1,
      'authorId', pg_temp.uid('user', pg_temp.reviewer(n, r, :members)), 'authorName', 'Perf reviewer')) from generate_series(1, 8) k),
    'strokes', (select jsonb_agg(jsonb_build_object('id', 's' || k, 'type', 'pen', 'page', 1, 'points',
      (select jsonb_agg(jsonb_build_array(round((random() * 600 + 0 * (n + r + k + pt))::numeric, 2), round((random() * 800)::numeric, 2), 0.5)) from generate_series(1, 40) pt))) from generate_series(1, 10) k))
from generate_series(1, :members) n, generate_series(1, 3) r
where n % 2 = 1 and (n / 2) % 4 >= r;
insert into csc.resume_review_revisions (review_id, resume_asset_id, version, editor_name, summary, annotations_json)
select r.id, r.resume_asset_id, v, 'Perf reviewer', 'Edited', r.annotations_json from csc.resume_reviews r, generate_series(1, 3) v;
insert into csc.resume_review_audio (review_id, comment_id, author_user_id, author_name, media_type, bytes, duration_ms)
select pg_temp.uid('review' || 1, n), 'voice-' || n, pg_temp.uid('user', pg_temp.reviewer(n, 1, :members)), 'Perf reviewer', 'audio/webm', pg_temp.blob(100, n), 20000
from generate_series(1, :members) n where n % 2 = 1 and (n / 2) % 12 = 1;
insert into csc.resume_review_archives (review_id, candidate_user_id, resume_sha256, resume_bytes, annotations_json, version, archived_at)
select r.id, r.candidate_user_id, md5(r.id::text), pg_temp.blob(150, n), r.annotations_json, 1, now() - interval '60 days'
from generate_series(1, :members) n join csc.resume_reviews r on r.id = pg_temp.uid('review' || 1, n) where (n / 2) % 12 = 5;
insert into csc.member_interviews (auth_user_id, company_id)
select pg_temp.uid('user', n), c.id from generate_series(1, :members) n
cross join lateral (select id from csc.companies order by md5(id::text || n) limit 1 + n % 3) c where n % 4 = 0;

insert into csc.events (id, title, location, starts_at, ends_at, status, created_by, calendar_id, calendar_event_id, foundry_event)
select pg_temp.uid('event', n), 'Perf event ' || n, 'Sennott Square', t, t + interval '1 hour', 'active', pg_temp.uid('user', 1), 'perf', 'perf' || n, n % 6 = 0
from (select n, now() + interval '30 days' - n * interval '5 days' as t from generate_series(1, 150) n) e;
insert into csc.attendance (event_id, auth_user_id, checked_in_at)
select e.id, p.auth_user_id, e.starts_at from csc.events e, csc.profiles p where e.starts_at < now() and random() < 0.08;

insert into csc.point_claims (auth_user_id, category_code, url, normalized_url, points_awarded, status, status_reason, awarded_at, summary)
select pg_temp.uid('user', 1 + (n % (:members / 3))), 'leetcode', 'https://leetcode.com/problems/p' || n, 'https://leetcode.com/problems/p' || n, 10,
  case when n % 40 = 0 then 'revoked' when n % 35 = 0 then 'withdrawn' else 'awarded' end,
  case when n % 40 = 0 then 'Duplicate' end,
  now() - (random() * 200) * interval '1 day', 'Used a monotonic stack.'
from generate_series(1, :members * 25) n;
insert into csc.point_claim_links (auth_user_id, normalized_url, claim_id) select auth_user_id, normalized_url, id from csc.point_claims;

analyze;
