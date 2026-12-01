#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
head=1111111111111111111111111111111111111111
pin=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
new_image=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
original_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
new_container=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

if [[ "${1:-}" == --run ]]; then
  state=$2 fault=$3 action=${4:-postgres-upgrade}
  source_dir=$PWD pending="$state/request.json" log_root="$state/logs" events="$state/events"
  clean_env=() docker_env=()
  source deploy/libexec/production-release.sh
  source deploy/libexec/postgres-maintenance.sh
  source deploy/libexec/postgres-collation.sh
  die() { printf '%s\n' "$*" >&2; exit 1; }
  image_id() { printf '%s\n' "$pin"; }
  postgres_conflicts_clear() { return 0; }
  postgres_writes_stopped() { return 0; }
  postgres_schema_matches() { return 0; }
  postgres_disk_gate() { return 0; }
  postgres_existing_backup() { return 0; }
  postgres_template_probe() { printf 'probe\n' >>"$events"; }
  postgres_locale_runtime() {
    local provider=2.41
    if [[ "$1" == candidate && "$fault" == locale-drift ]]; then provider=2.42; fi
    printf 'glibc %s\nlibc6=fixture-%s\nlocale-data-fixture\n' "$provider" "$1"
  }
  postgres_container() { cat "$state/container"; }
  postgres_identity() {
    local image=$pin
    if [[ "$1" == "$new_container" ]]; then image=$new_image; fi
    printf '%s|running|healthy|volume:fixture-volume\n' "$image"
  }
  postgres_sql() {
    case "$2" in
      'SHOW server_version_num') if [[ "$1" == "$new_container" ]]; then echo 180007; else echo 180006; fi ;;
      *system_identifier*) echo 10001 ;;
      *) return 98 ;;
    esac
  }
  postgres_snapshot() {
    local cluster=10001
    if [[ -f "$state/different-cluster" ]]; then cluster=10002; fi
    printf '{"cluster":"%s","database":100,"extensions":{},"migrations":[1,"fixture"],"roles":{},"rows":[1,1,1]}\n' "$cluster" |
      jq -cS .
  }
  postgres_collation_report() {
    jq -cn --arg status "$(cat "$state/collation")" --arg jsonVersion "18.6" '{
      status:$status, serverVersion:$jsonVersion, cluster:"10001",databases:[]}'
  }
  postgres_rebuild_collation() {
    printf 'rebuild-%s\n' "$2" >>"$events"
    if [[ "$2" == lumina_crm ]]; then printf 'HEALTHY\n' >"$state/collation"; fi
  }
  docker() {
    case "$*" in
      'image inspect --format {{.Id}} '*) echo "$new_image" ;;
      'image inspect --format {{.Os}}/{{.Architecture}} '*) echo linux/amd64 ;;
      'image tag '*) return 0 ;;
      'run --rm --pull never --network none --entrypoint sh '*) echo 'postgres (PostgreSQL) 18.7' ;;
      'run --rm --pull never --network none --read-only '*) return 0 ;;
      *) return 98 ;;
    esac
  }
  compose() {
    shift
    case "$1" in
      config) echo '{"services":{"postgres":{"environment":{"PGDATA":"/var/lib/postgresql/18/docker"},"volumes":[{"type":"volume","target":"/var/lib/postgresql","source":"data"}]}},"volumes":{"data":{"external":true,"name":"fixture-volume"}}}' ;;
      stop) printf 'stop\n' >>"$events" ;;
      *) return 98 ;;
    esac
  }
  release_command() {
    case "$*" in
      *'docker pull'*) printf 'pull\n' >>"$events" ;;
      *'--force-recreate'*) printf 'replace\n' >>"$events"
        [[ "$fault" != replace ]] || return 1
        echo "$new_container" >"$state/container" ;;
      *) return 98 ;;
    esac
  }
  one_off() {
    printf '%s\n' "$2" >>"$events"
    if [[ "$2" == backup ]]; then
      [[ "$fault" != backup ]] || return 1
      local attempt
      attempt=$(grep -c '^backup$' "$events")
      printf 'BACKUP_FILE=lumina-crm-20261001T00000%sZ.dump.enc\n' "$attempt" >>"$log"
    elif [[ "$2" == restore-test ]]; then
      [[ "$restore_expected_cluster" == 10001 ]] || return 1
      if [[ "$fault" == identity ]]; then touch "$state/different-cluster"; fi
      [[ "$fault" != restore && "$fault" != identity ]]
    else return 98
    fi
  }
  wait_for_application() { printf 'start\n' >>"$events"; }
  running_images_match() { return 0; }
  readiness() { echo '{"checks":{"environment":true,"auth":true,"database":true,"workers":true}}'; }
  public_readiness() { return 0; }
  postgres_maintenance
  exit
fi

fixtures=$(mktemp -d)
trap 'rm -r -- "$fixtures"' EXIT
setup() {
  fixture="$fixtures/$1"
  mkdir -p "$fixture"
  echo "$original_id" >"$fixture/container"
  echo "${2:-HEALTHY}" >"$fixture/collation"
  jq -cn --arg commit "$head" '{commit:$commit,currentImage:("lumina-crm:"+$commit),
    operationsImage:("lumina-crm-ops:"+$commit),version:"3.48.6"}' >"$fixture/last-success.json"
  accepted=$(cat "$fixture/last-success.json")
  printf 'LUMINA_IMAGE=lumina-crm:%s\nLUMINA_OPS_IMAGE=lumina-crm-ops:%s\n' "$head" "$head" >"$fixture/compose.env"
  touch "$fixture/events"
}
expect() {
  local expected=$1 code=0
  shift
  bash "$0" --run "$fixture" "$@" >"$fixture/output" 2>&1 || code=$?
  if [[ "$code" != "$expected" ]]; then cat "$fixture/output"; return 1; fi
  [[ "$accepted" == "$(cat "$fixture/last-success.json")" ]]
}
events_are() { [[ "$(paste -sd, "$fixture/events")" == "$1" ]]; }
result() { jq -er '.result' "$fixture"/request-*.json; }

setup preflight REPAIRABLE
expect 1 none
events_are ''
[[ ! -e "$fixture/request.json" ]]

setup diagnosis REPAIRABLE
expect 2 none postgres-collation-check
events_are ''
[[ ! -e "$fixture/request.json" ]]

setup runtime-drift
expect 1 locale-drift
events_are probe,pull
[[ ! -e "$fixture/request.json" ]]

for failure in backup restore; do
  setup "$failure"
  expect 1 "$failure"
  if [[ "$failure" == backup ]]; then events_are probe,pull,stop,backup,start
  else events_are probe,pull,stop,backup,restore-test,start
  fi
  [[ "$(result)" == FAILED_SERVICE_RESTORED && ! -e "$fixture/request.json" ]]
done

setup identity
expect 1 identity
events_are probe,pull,stop,backup,restore-test
[[ "$(jq -r .stage "$fixture/request.json")" == quiesce ]]

setup failed-replace
expect 1 replace
events_are probe,pull,stop,backup,restore-test,replace
[[ "$(jq -r .stage "$fixture/request.json")" == replace ]]
expect 1 none resume
events_are probe,pull,stop,backup,restore-test,replace

setup success
expect 0 none
events_are probe,pull,stop,backup,restore-test,replace,start
[[ "$(result)" == SUCCESS ]]

setup legacy
jq -cn --arg head "$head" --arg old "$original_id" --arg image "$pin" '
  {entrypoint:"bash",mode:"postgres-upgrade",stage:"quiesce",requestId:"11111111-1111-1111-1111-111111111111",
   targetCommit:$head,acceptedCommit:$head,volume:"fixture-volume",oldContainer:$old,oldImage:$image}' >"$fixture/request.json"
expect 0 none resume
events_are start
[[ "$(result)" == CANCELLED ]]

setup repair REPAIRABLE
expect 1 restore postgres-collation-repair
events_are stop,backup,rebuild-template1,probe,rebuild-postgres,restore-test
[[ "$(jq -r .stage "$fixture/request.json")" == restore-before ]]
expect 0 none resume
events_are stop,backup,rebuild-template1,probe,rebuild-postgres,restore-test,restore-test,rebuild-lumina_crm,backup,restore-test,start
[[ "$(result)" == SUCCESS ]]
expect 0 none postgres-collation-repair
events_are stop,backup,rebuild-template1,probe,rebuild-postgres,restore-test,restore-test,rebuild-lumina_crm,backup,restore-test,start
printf 'PASS PostgreSQL preflight, pre-replace recovery and nonzero result, replace guard, repair phases and legacy resume\n'
