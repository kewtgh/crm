#!/usr/bin/env bash
# Run inside a new, disposable PostgreSQL 18 cluster with bash, psql and jq.
set -Eeuo pipefail
[[ "${CRM_POSTGRES_COLLATION_DISPOSABLE:-}" == 1 ]]
cd "$(dirname "$0")/.."
source_dir=$PWD
source deploy/libexec/postgres-collation.sh
phase() { printf '%s\n' "$*"; }
postgres_sql() {
  local options='-c lock_timeout=5s -c search_path=pg_catalog'
  case "${4:-}" in
    ro|scan) options+=' -c default_transaction_read_only=on' ;;
  esac
  if [[ "${inject_reindex_failure:-}" == yes && "$2" == "REINDEX DATABASE lumina_crm" ]]; then return 1; fi
  PGOPTIONS="$options" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d "${3:-lumina_crm}" -c "$2"
}
run_sql() { postgres_sql fixture "$2" "$1"; }
report() { postgres_collation_report fixture; }
disposition() {
  report | jq -er --arg db "$1" '.databases[] | select(.name==$db) | .status'
}
recreate_stale() {
  local name=$1 connection=$2
  run_sql "$connection" "ALTER DATABASE $name IS_TEMPLATE false"
  run_sql "$connection" "DROP DATABASE $name"
  run_sql "$connection" "CREATE DATABASE $name TEMPLATE template0 COLLATION_VERSION 'fixture-old'"
  if [[ "$name" == template1 ]]; then run_sql "$connection" 'ALTER DATABASE template1 IS_TEMPLATE true'; fi
}

[[ "$(run_sql postgres 'SELECT string_agg(datname,'\'','\'' ORDER BY datname) FROM pg_database')" == postgres,template0,template1 ]]
run_sql postgres 'CREATE DATABASE lumina_crm'
report | jq -e '.status=="HEALTHY" and any(.databases[]; .name=="template0" and .status=="TEMPLATE0_EXPECTED")' >/dev/null
recreate_stale template1 postgres
recreate_stale lumina_crm postgres
recreate_stale postgres lumina_crm
for database in template1 postgres lumina_crm; do [[ "$(disposition "$database")" == REPAIRABLE ]]; done
if (die() { exit 33; }; postgres_collation_gate fixture) >/tmp/lumina-collation-gate.log; then exit 1; else [[ "$?" == 33 ]]; fi
if postgres_template_probe fixture >/tmp/lumina-collation-probe.log 2>&1; then exit 1; fi
grep -i -q 'template1.*collation version mismatch' /tmp/lumina-collation-probe.log

postgres_rebuild_collation fixture template1
postgres_template_probe fixture
if (die() { exit 33; }; postgres_collation_gate fixture) >/tmp/lumina-collation-gate.log; then exit 1; else [[ "$?" == 33 ]]; fi
postgres_rebuild_collation fixture postgres
if (die() { exit 33; }; postgres_collation_gate fixture) >/tmp/lumina-collation-gate.log; then exit 1; else [[ "$?" == 33 ]]; fi
run_sql lumina_crm "
  CREATE COLLATION public.fixture_order (provider=libc, locale='en_US.utf8', version='fixture-old');
  CREATE TABLE public.fixture_people(name text NOT NULL CHECK (name ~ '^[[:alpha:]]+$'));
  INSERT INTO public.fixture_people VALUES ('Ada'), ('Zoë');
  CREATE UNIQUE INDEX fixture_people_order ON public.fixture_people ((lower(name)) COLLATE public.fixture_order);
  CREATE MATERIALIZED VIEW public.fixture_summary AS SELECT name FROM public.fixture_people ORDER BY name;
  CREATE TABLE public.fixture_partitioned(name text) PARTITION BY RANGE (name);
  ALTER TABLE public.fixture_people ADD folded text GENERATED ALWAYS AS (lower(name)) STORED;"
report | jq -e '.status=="REVIEW_REQUIRED" and
  ([.databases[].objects.review[]?.reason] | sort | . == ["collatable_generated_column","materialized_view","partition"]) and
  any(.databases[].objects.explicit[]?.dependencies[]?; .index == true)' >/dev/null
run_sql lumina_crm 'DROP MATERIALIZED VIEW public.fixture_summary;
  DROP TABLE public.fixture_partitioned; ALTER TABLE public.fixture_people DROP COLUMN folded'
[[ "$(disposition lumina_crm)" == REPAIRABLE ]]
if inject_reindex_failure=yes postgres_rebuild_collation fixture lumina_crm; then exit 1; fi
[[ "$(run_sql lumina_crm "SELECT datcollversion FROM pg_database WHERE datname='lumina_crm'")" == fixture-old ]]
[[ "$(run_sql lumina_crm "SELECT collversion FROM pg_collation WHERE collname='fixture_order'")" == fixture-old ]]
postgres_rebuild_collation fixture lumina_crm
[[ "$(disposition lumina_crm)" == HEALTHY ]]
[[ "$(run_sql lumina_crm 'SELECT count(*) FROM public.fixture_people')" == 2 ]]
index_file=$(run_sql lumina_crm "SELECT pg_relation_filenode('public.fixture_people_order')")
postgres_rebuild_collation fixture lumina_crm
[[ "$(run_sql lumina_crm "SELECT pg_relation_filenode('public.fixture_people_order')")" == "$index_file" ]]
[[ "$(disposition template0)" == TEMPLATE0_EXPECTED ]]
echo 'PASS PostgreSQL 18 collation inventory, template clone, index/metadata ordering and idempotency'
