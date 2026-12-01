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
  if [[ "$action" == backup-verify ]]; then pin=lumina-crm-20261001T000001Z.dump.enc; fi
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
  postgres_disk_gate() { backup_minimum_bytes=100; }
  postgres_backup_context() { printf '%s\n' '{"cluster":"10001","database":"100","volume":"fixture-volume","serverVersion":180007}'; }
  backup_control() {
    printf '%s:%s\n' "$1" "$2" >>"$state/capacity"
    if [[ "$fault" == full-capacity || ( "$fault" == two-slots && "$2" == 2 ) ||
      ( "$fault" == capacity-drift && "$1" == check && -s "$events" ) ]]; then
      printf '%s\n' 'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_RETENTION_SLOTS_PROTECTED"}'
      return 1
    fi
  }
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
      [[ "$backup_protected" == 1 && "$backup_request" == "$(jq -r .requestId <<<"$journal")" ]] || return 1
      printf 'BACKUP_FILE=lumina-crm-20261001T00000%sZ.dump.enc\nBACKUP_SET_ID=11111111-1111-4111-8111-%012d\n' "$attempt" "$attempt" >>"$log"
    elif [[ "$2" == restore-test ]]; then
      [[ "$restore_expected_cluster" == 10001 ]] || return 1
      if [[ "$fault" == identity ]]; then touch "$state/different-cluster"; fi
      [[ "$fault" != restore && "$fault" != identity ]] || return 1
      printf 'BACKUP_RESTORE_RECEIPT={"identity":"%064d","file":"%s"}\n' 1 "$4" >>"$log"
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

capacity_result() (
  local fixture_stdout=$1 command_status=$2
  source deploy/libexec/production-release.sh
  source deploy/libexec/postgres-maintenance.sh
  state="$fixtures/capacity" pending="$fixtures/capacity/request.json" envfile=fixture.env
  source_dir=$PWD log="$state/log" clean_env=() docker_env=()
  mkdir -p "$state"
  : >"$log"
  postgres_backup_context() { printf '%s\n' '{"cluster":"10001","database":"100","volume":"fixture-volume","serverVersion":180007}'; }
  release_command() {
    [[ "${*: -3}" == 'backup backup-state check' && "$*" == *"$backup_evidence:/run/lumina-backup-evidence.json:ro"* &&
       "$(stat -c %a -- "$backup_evidence")" == 444 && "$release_trace_timeout" == 1 ]] || return 89
    printf '%s\n' "$fixture_stdout"
    return "$command_status"
  }
  backup_control check 1 0
)

expect_capacity_failure() {
  local expected=$1 command_status=$2 output=$3 actual=0 response
  response=$(capacity_result "$output" "$command_status") || actual=$?
  [[ "$actual" == "$((command_status == 0 ? 1 : command_status))" && "$response" != *fixture-private-value* ]]
  jq -es --arg code "$expected" --argjson status "$command_status" '
    length == 1 and (.[0] | .status == "BLOCKED" and .code == $code and .exitCode == $status
      and (.summary | type == "string" and length > 0))' <<<"${response#BACKUP_CAPACITY=}" >/dev/null
}

ready='BACKUP_CAPACITY={"status":"READY","requiredSlots":1,"minimumBytes":"0","limit":3,"complete":0,"protected":0,"rotatable":0,"sets":[],"freeBytes":"200"}'
[[ "$(capacity_result "$ready" 0 | sed -n 's/^BACKUP_CAPACITY=//p' | jq -r .status)" == READY ]]
expect_capacity_failure BACKUP_CONTAINER_COMMAND_ERROR 3 'Error: LUMINA_CONTAINER_COMMAND_NOT_ALLOWED'
expect_capacity_failure BACKUP_CONTAINER_START_FAILED 125 'daemon start failed fixture-private-value'
expect_capacity_failure BACKUP_CONTAINER_EXECUTION_FAILED 137 $'BACKUP_STATE_STARTED=1\nfixture-private-value'
expect_capacity_failure BACKUP_CONTAINER_TIMED_OUT 124 "$ready"
expect_capacity_failure BACKUP_CONTAINER_TIMED_OUT 137 $'BACKUP_STATE_STARTED=1\ntimeout: sending signal KILL to command fixture-private-value'
expect_capacity_failure BACKUP_CAPACITY_REPORT_MISSING 0 'unrelated output fixture-private-value'
expect_capacity_failure BACKUP_CAPACITY_REPORT_INVALID 0 'BACKUP_CAPACITY='
expect_capacity_failure BACKUP_CAPACITY_REPORT_INVALID 0 'BACKUP_CAPACITY={"status":"READY"}'
expect_capacity_failure BACKUP_CAPACITY_REPORT_INVALID 0 "$ready"$'\n'"$ready"
expect_capacity_failure BACKUP_CONTAINER_EXECUTION_FAILED 7 "$ready"
expect_capacity_failure BACKUP_MAINTENANCE_EVIDENCE_UNREADABLE 1 \
  'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_MAINTENANCE_EVIDENCE_UNREADABLE","systemError":"EACCES"}'

wrapper_status=0
wrapper_timeout=$(
  source deploy/libexec/production-release.sh
  LC_ALL=C release_trace_timeout=1 release_command 0.1s sleep 5 2>&1
) || wrapper_status=$?
[[ "$wrapper_status" == 124 ]]
grep -Eq '^timeout: sending signal TERM to command' <<<"$wrapper_timeout"
[[ "$wrapper_timeout" != *'unbound variable'* ]]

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

setup no-upgrade-slot
expect 1 full-capacity
events_are ''
grep -Fq BACKUP_RETENTION_SLOTS_PROTECTED "$fixture/output"
[[ ! -e "$fixture/request.json" ]]

setup no-two-collation-slots REPAIRABLE
expect 1 two-slots postgres-collation-repair
events_are ''
grep -Fxq 'reconcile:2' "$fixture/capacity"
[[ ! -e "$fixture/request.json" ]]

setup capacity-changed
expect 1 capacity-drift
events_are probe,pull
[[ ! -e "$fixture/request.json" ]]

setup verify
expect 0 none backup-verify
events_are restore-test
jq -e '.protocol==1 and .result=="FULL_RESTORE_VERIFIED" and .cluster=="10001" and .serverVersion==180007
  and .file=="lumina-crm-20261001T000001Z.dump.enc"' "$fixture"/backup-restore-*.json >/dev/null
grep -Fxq 'reconcile:0' "$fixture/capacity"

setup verify-failed
expect 1 restore backup-verify
events_are restore-test
[[ ! -e "$fixture/capacity" ]]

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

# Both installed batch jobs acquire the same deploy lock as maintenance.
for unit in backup restore-test; do
  grep -Eq '^ExecStart=.*flock -n /var/lib/lumina-crm/deploy.lock ' "deploy/systemd/lumina-crm-$unit.service"
done
grep -Fxq 'exec 8<>/var/lib/lumina-crm/deploy.lock' deploy/production.sh
(
  exec 8<>"$fixtures/deploy.lock"
  flock -n 8
  if flock -n -E 73 "$fixtures/deploy.lock" touch "$fixtures/bypassed"; then exit 1; else [[ "$?" == 73 ]]; fi
  [[ ! -e "$fixtures/bypassed" ]]
)
flock -n "$fixtures/deploy.lock" true
printf 'PASS PostgreSQL capacity preflight, shared locks, pre-replace recovery, replace guard, repair phases and legacy resume\n'
