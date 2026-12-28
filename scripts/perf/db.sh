#!/usr/bin/env bash
# Manage a disposable benchmark database. It never touches the local Supabase stack.
#   db.sh up            start Postgres, apply the base migrations, and seed template databases
#   db.sh migrate NAME  apply the migrations this checkout adds to database NAME
#   db.sh clone NAME    copy the 800-member template (perf_800) to database NAME
#   db.sh drop NAME     drop one perf_* database
#   db.sh psql NAME ... run psql against a benchmark database
#   db.sh down          remove the benchmark container and its data
# The base is where this branch left origin/master. PERF_BASE names another commit.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
name=perf10x-pg
password=perf-local-only
pg_image=$(docker images ghcr.io/supabase/postgres --format '{{.Repository}}:{{.Tag}}' | head -1)
auth_image=$(docker images ghcr.io/supabase/gotrue --format '{{.Repository}}:{{.Tag}}' | head -1)
sql() { local db=$1; shift; docker exec -i -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U postgres -d "$db" -v ON_ERROR_STOP=1 -q "$@"; }
case ${1:-} in
up)
  : "${pg_image:?Pull the Supabase images first (mise run db:start)}" "${auth_image:?Pull the Supabase images first}"
  docker inspect $name >/dev/null 2>&1 || docker run -d --name $name --cpus 4 --memory 2g -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=$password "$pg_image" >/dev/null
  until docker exec $name pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; do sleep 1; done
  # Connections to the source database are closed once it is migrated.
  if [ "$(sql template1 -Atc "select datallowconn from pg_database where datname = 'postgres'")" = t ]; then
    docker run --rm --network container:$name -e GOTRUE_DB_DRIVER=postgres \
      -e DATABASE_URL="postgres://supabase_auth_admin:$password@127.0.0.1:5432/postgres?search_path=auth" \
      -e GOTRUE_SITE_URL=http://localhost -e API_EXTERNAL_URL=http://localhost \
      -e GOTRUE_JWT_SECRET=perf-local-placeholder-secret-000000 "$auth_image" auth migrate >/dev/null
    base=$(git -C "$root" rev-parse --verify "${PERF_BASE:-$(git -C "$root" merge-base HEAD origin/master)}^{commit}")
    # Copies inherit this list, so "migrate" knows what each one still needs.
    sql postgres -c "create schema perf; create table perf.applied (name text primary key)"
    for f in $(git -C "$root" ls-tree --name-only "$base" supabase/migrations/ | grep '\.sql$'); do
      git -C "$root" show "$base:$f" | sql postgres -1 -f - 2>/dev/null
      sql postgres -c "insert into perf.applied values ('${f##*/}')"
    done
  fi
  # Supabase background workers hold the source database open; drop them so it can be cloned.
  docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d template1 -qAt \
    -c "alter database postgres allow_connections false" \
    -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres'" >/dev/null
  for members in ${PERF_SCALES:-800 4000}; do
    docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d template1 -qc "create database perf_$members template postgres owner postgres"
  done
  pids=()
  for members in ${PERF_SCALES:-800 4000}; do
    (docker exec -i -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d "perf_$members" -v ON_ERROR_STOP=1 -q -v members="$members" -f - <"$root/scripts/perf/seed.sql" >/dev/null
    docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d "perf_$members" -qc "vacuum analyze") &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid"; done ;;
clone) docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d template1 -qc "create database \"$2\" template ${3:-perf_800} owner postgres" ;;
migrate)
  [[ $2 == perf_* ]] || { echo "Only perf_* databases can be migrated." >&2; exit 2; }
  applied=$(sql "$2" -Atc "select name from perf.applied")
  for f in "$root"/supabase/migrations/*.sql; do
    name_only=${f##*/}
    grep -qxF "$name_only" <<<"$applied" && continue
    sql "$2" -1 -f - <"$f"
    sql "$2" -c "insert into perf.applied values ('$name_only')"
    echo "Applied $name_only to $2"
  done
  docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d "$2" -qc "vacuum analyze" ;;
drop)
  [[ $2 == perf_* ]] || { echo "Only perf_* databases can be dropped." >&2; exit 2; }
  docker exec -e PGPASSWORD=$password $name psql -h 127.0.0.1 -U supabase_admin -d template1 -qc "drop database if exists \"$2\" with (force)" ;;
psql) db=$2; shift 2; sql "$db" "$@" ;;
down) docker rm -fv $name ;;
*) sed -n '2,10p' "$0"; exit 2 ;;
esac
