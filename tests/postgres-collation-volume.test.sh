#!/usr/bin/env bash
# Seed and verify the same disposable volume in the official Bookworm and
# Trixie images. The test runner must keep that volume isolated and unpublished.
set -Eeuo pipefail
[[ "${CRM_POSTGRES_COLLATION_DISPOSABLE:-}" == 1 ]]
cd "$(dirname "$0")/.."
export PGHOST=127.0.0.1 PGUSER=postgres PGPASSWORD="${POSTGRES_PASSWORD:-}"
db() { psql -XqAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }

if [[ "${1:-}" == seed ]]; then
  . /etc/os-release
  [[ "$VERSION_CODENAME" == bookworm && "$(getconf GNU_LIBC_VERSION)" == 'glibc 2.36' ]]
  [[ "$(db lumina_crm 'SELECT count(*) FROM pg_namespace WHERE nspname NOT LIKE $$pg_%$$')" == 2 ]]
  db lumina_crm "
    CREATE TABLE public.locale_fixture(id integer PRIMARY KEY, name text NOT NULL CHECK (name <> ''));
    INSERT INTO public.locale_fixture VALUES (1, 'Élodie'),(2,'Ada'),(3,'zoë');
    CREATE UNIQUE INDEX locale_fixture_name ON public.locale_fixture(name);"
  db lumina_crm "SELECT (pg_control_system()).system_identifier::text || ':' ||
    (SELECT oid::text || ':' || datcollversion FROM pg_database WHERE datname=current_database());"
  exit
fi

[[ "${1:-}" == verify && "${2:-}" =~ ^[0-9]+:[0-9]+:2\.36$ ]]
. /etc/os-release
[[ "$VERSION_CODENAME" == trixie && "$(getconf GNU_LIBC_VERSION)" == 'glibc 2.41' ]]
source_dir=$PWD
source deploy/libexec/postgres-collation.sh
phase() { printf '%s\n' "$*"; }
die() { printf '%s\n' "$*" >&2; exit 33; }
postgres_sql() { db "${3:-lumina_crm}" "$2"; }
identity() {
  db lumina_crm "SELECT (pg_control_system()).system_identifier::text || ':' ||
    (SELECT oid FROM pg_database WHERE datname=current_database());"
}
[[ "$(identity)" == "${2%:*}" ]]
postgres_collation_report fixture | jq -e '.status=="REPAIRABLE" and
  ([.databases[] | select(.status=="REPAIRABLE") | .name] == ["lumina_crm","postgres","template1"]) and
  any(.databases[]; .name=="template0" and .recorded==null and .status=="TEMPLATE0_EXPECTED")' >/dev/null
if (postgres_collation_gate fixture) >/tmp/collation-gate.log 2>&1; then exit 1; else [[ "$?" == 33 ]]; fi
if postgres_template_probe fixture >/tmp/collation-probe.log 2>&1; then exit 1; fi
grep -qi 'template1.*collation version mismatch' /tmp/collation-probe.log

scratch=$(mktemp -d)
trap 'rm -r -- "$scratch"' EXIT
pg_dump --format=custom --no-owner --no-acl --file "$scratch/before.dump" lumina_crm
file=$(db lumina_crm "SELECT pg_relation_filenode('public.locale_fixture_name')")
postgres_rebuild_collation fixture template1
postgres_template_probe fixture
postgres_rebuild_collation fixture postgres
restore_and_check() {
  db postgres 'CREATE DATABASE locale_fixture_restore TEMPLATE template1'
  pg_restore --exit-on-error --no-owner --no-acl -d locale_fixture_restore "$1"
  [[ "$(db locale_fixture_restore "SELECT string_agg(name, ',' ORDER BY id) FROM public.locale_fixture")" == 'Élodie,Ada,zoë' ]]
  db postgres 'DROP DATABASE locale_fixture_restore'
}
restore_and_check "$scratch/before.dump"
postgres_rebuild_collation fixture lumina_crm
[[ "$(identity)" == "${2%:*}" ]]
[[ "$(db lumina_crm "SELECT pg_relation_filenode('public.locale_fixture_name')")" != "$file" ]]
db lumina_crm "SET enable_seqscan=off; EXPLAIN SELECT * FROM public.locale_fixture WHERE name='Élodie'" |
  grep -q 'locale_fixture_name'
[[ "$(db lumina_crm "SELECT id FROM public.locale_fixture WHERE name='Élodie'")" == 1 ]]
pg_dump --format=custom --no-owner --no-acl --file "$scratch/after.dump" lumina_crm
restore_and_check "$scratch/after.dump"
postgres_collation_report fixture | jq -e '.status=="HEALTHY"' >/dev/null
echo 'PASS Bookworm to Trixie on the same volume, stop gate, index rebuild, pre/post backup restore and query'
