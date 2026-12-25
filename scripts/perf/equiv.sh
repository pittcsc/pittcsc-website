#!/usr/bin/env bash
# Compare API behaviour of two perfbench binaries on adversarial fixtures.
#   equiv.sh build                          (re)create the perf_equiv template
#   equiv.sh BASE CANDIDATE [MIGRATION...]  record both and report every difference
# Each binary runs on its own copy of perf_equiv, so writes and cold state match.
# MIGRATION files are applied to the candidate's copy only. The base runs twice:
# anything that differs between its own runs is reported as unstable, not hidden.
# Results stay in $EQUIV_OUT (default: a new temporary directory). EQUIV_REUSE=1
# keeps the base recordings already there, to check several candidates in a row.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
db() { "$here/db.sh" "$@"; }
admin() { docker exec -i -e PGPASSWORD=perf-local-only perf10x-pg psql -h 127.0.0.1 -U supabase_admin -v ON_ERROR_STOP=1 -q "$@"; }
if [ "${1:-}" = build ]; then
  db drop perf_equiv
  db clone perf_equiv postgres
  admin -d perf_equiv -f - <"$here/equiv.sql"
  exit
fi
[ $# -ge 2 ] || { sed -n '2,10p' "$0"; exit 2; }
base=$1 candidate=$2
shift 2
out=${EQUIV_OUT:-$(mktemp -d)}
mkdir -p "$out"
copy=perf_equiv_run_$$
trap 'db drop "$copy"' EXIT
record() { # NAME BINARY [MIGRATION...]
  local name=$1 binary=$2
  shift 2
  db drop "$copy"
  db clone "$copy" perf_equiv
  for migration in "$@"; do db psql "$copy" -1 -f - <"$migration"; done
  "$binary" -db "postgres://postgres:perf-local-only@127.0.0.1:55432/$copy?sslmode=disable" -record "$out/$name.jsonl"
}
if [ -z "${EQUIV_REUSE:-}" ]; then
  record base "$base"
  record base-again "$base"
fi
record candidate "$candidate" "$@"
echo "Records: $out"
"$base" -diff "$out/base.jsonl,$out/base-again.jsonl,$out/candidate.jsonl"
