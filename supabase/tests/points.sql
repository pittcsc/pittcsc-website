-- Check private points storage without changing member data.
begin;
do $$
declare
  relation text;
  role_name text;
begin
  foreach relation in array array[
    'csc.point_categories', 'csc.point_claims',
    'csc.point_claim_links', 'csc.point_claim_audit'
  ] loop
    if not exists (select 1 from pg_class where oid = relation::regclass and relrowsecurity) then
      raise exception 'Point table must enable RLS: %', relation;
    end if;
    foreach role_name in array array['anon', 'authenticated'] loop
      if has_table_privilege(role_name, relation, 'SELECT,INSERT,UPDATE,DELETE') then
        raise exception 'Browser role must not access private point table: %', relation;
      end if;
    end loop;
  end loop;
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_sequence_privilege(role_name, 'csc.point_claim_audit_id_seq', 'USAGE,SELECT,UPDATE') then
      raise exception 'Browser role must not access point audit sequence';
    end if;
  end loop;
  if (select count(*) from csc.point_categories where active and points = 10) <> 3 then
    raise exception 'Initial point categories or values are missing';
  end if;
end;
$$;
-- Copy the actual checks and defaults without requiring an Auth fixture.
create temporary table test_claims (like csc.point_claims including defaults including constraints);
insert into test_claims (auth_user_id, category_code, url, normalized_url, points_awarded)
values (gen_random_uuid(), 'paper', 'https://example.org', 'https://example.org', 10);

do $$
declare
  invalid_summary text;
begin
  if exists (select 1 from test_claims where summary is not null) then
    raise exception 'An omitted summary must be NULL';
  end if;
  update test_claims set summary = 'a';
  update test_claims set summary = repeat('x', 10000);
  update test_claims set summary = null;
  foreach invalid_summary in array array['', repeat('x', 10001)] loop
    begin
      update test_claims set summary = invalid_summary;
      raise exception 'Accepted invalid summary length %', char_length(invalid_summary);
    exception when check_violation then
      null;
    end;
  end loop;
end;
$$;
rollback;
