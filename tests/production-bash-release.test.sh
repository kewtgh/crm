#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
old=1111111111111111111111111111111111111111
new=2222222222222222222222222222222222222222

if [[ ${1:-} == --run ]]; then
  state=$2 action=$3 fault=${4:-} log_root="$2/logs" source_dir="$2/source"
  pending="$state/request.json" target=$new events="$state/events"
  die() { printf '%s\n' "$*" >&2; exit 1; }
  source deploy/libexec/production-release.sh
  setting() { if [[ -f "$state/transition" ]]; then cat "$state/transition"; fi; }
  if [[ -f "$state/pin" ]]; then pin=$new; fi
  image_id() {
    local digits
    if [[ "$2" == "$old" ]]; then digits=1; else digits=2; fi
    printf 'sha256:%064d\n' "$digits"
  }
  schema() { printf '{"count":%s,"digest":"%064d","head":"migration-%s"}\n' "$1" "$1" "$1"; }
  image_schema() {
    if [[ ${1: -1} == 1 ]]; then schema 1; else schema "${2:-2}"; fi
  }
  docker() {
    case "$1 $2" in
      'container ls') return 0 ;;
      'image ls') return 0 ;;
      'image inspect') return 1 ;;
      'buildx du') printf 'Total: 3GB\n'; return 0 ;;
      'buildx prune')
        [[ ! -e "$pending" && -f "$state/request-$deployment_id.json" ]] &&
          jq -e --arg target "$target" '.commit == $target' "$accepted" >/dev/null &&
          jq -e '.result == "SUCCESS" and .requestArchived == true' "$state/latest.json" >/dev/null || return 1
        printf 'cleanup\n' >>"$events"
        [[ "$fault" != cleanup ]]
        return
        ;;
    esac
    [[ "$1" == ps && "$2" == -a ]]
    if [[ "$fault" == busy ]]; then printf '%s\n' lumina-crm-release-migrate; fi
    return 0
  }
  df() { printf 'Avail\n20000000000\n'; }
  compose() {
    shift
    if [[ "$1" == stop ]]; then printf 'stop\n' >>"$events"; fi
    return 0
  }
  runtime() { printf '%s\n' 'postgres|image|running|healthy'; }
  running_images_match() { [[ $(cat "$state/running") == "$2" ]]; }
  build_images() {
    printf 'build\n' >>"$events"
    [[ "$fault" != build ]] || die 'Injected build failure'
  }
  release_backup_capacity() {
    grep -Fqx "LUMINA_OPS_IMAGE=lumina-crm-ops:$new" "$1" || return 1
    if [[ "$fault" == backup-capacity ]]; then
      printf '%s\n' 'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_RETENTION_SLOTS_PROTECTED"}'
      return 1
    fi
  }
  one_off() {
    printf '%s\n' "$2" >>"$events"
    [[ "$fault" != "$2" ]] || return 1
    if [[ "$2" == backup && "${backup_transition:-}" == 1 ]]; then
      grep -Fqx "LUMINA_OPS_IMAGE=lumina-crm-ops:$new" "$1" || return 1
      if [[ "$fault" != backup-evidence ]]; then
        [[ "$backup_request" == "$request_id" ]] || return 1
        printf '%s\n' 'BACKUP_MODE=local' 'BACKUP_TRANSITION_CHECK=authenticated-archives-only' \
          'BACKUP_SET_ID=11111111-1111-4111-8111-111111111111' \
          'BACKUP_FILE=lumina-crm-20261001T000000Z.dump.enc' >>"$log"
      fi
    elif [[ "$2" == backup ]]; then
      grep -Fqx "LUMINA_OPS_IMAGE=lumina-crm-ops:$old" "$1" || return 1
    fi
    if [[ "$2" == migrate ]]; then
      printf '2\n' >"$state/count"
      if [[ "$fault" == signal-after-migration ]]; then kill -KILL "$BASHPID"; fi
    fi
  }
  database_schema() { schema "$(cat "$state/count")"; }
  readiness() { jq -cn --arg v "$1" '{version:$v}'; }
  wait_for_application() {
    printf 'switch\n' >>"$events"
    sed -n 's/^LUMINA_IMAGE=//p' "$1" >"$state/running"
  }
  public_readiness() { [[ "$fault" != edge ]]; }
  isolated_node() {
    if [[ "$*" == *createAcceptedRelease* ]]; then
      jq -c '{requestId:.request.requestId, commit:.target.commit, currentImage:.target.currentImage,
        operationsImage:.target.operationsImage, version:.target.version, releaseHealth}'
    else
      jq -c '{status:"HEALTHY"}'
    fi
  }
  release
  exit
fi

fixtures=$(mktemp -d)
trap 'rm -r -- "$fixtures"' EXIT

# The live-output pipeline must preserve BuildKit failure and keep raw output private.
pipeline_exit=0
(
  source deploy/libexec/production-release.sh
  die() { printf '%s\n' "$*" >&2; exit 1; }
  git() { printf 'fixture archive'; }
  release_command() {
    cat >/dev/null
    printf '#7 [verification 1/1] RUN private-fixture-token\n#7 0.1 private-fixture-token\n'
    return 24
  }
  builder=fixture target=$new build_proxy= clean_env=() docker_env=()
  log="$fixtures/build-private.log"
  build_images
) >"$fixtures/build-console.log" 2>&1 || pipeline_exit=$?
[[ "$pipeline_exit" == 1 ]]
grep -Fqx '#7 [verification 1/1]' "$fixtures/build-console.log"
grep -Fq 'verification build failed' "$fixtures/build-console.log"
grep -Fq 'private-fixture-token' "$fixtures/build-private.log"
if grep -Fq 'private-fixture-token' "$fixtures/build-console.log"; then exit 1; fi

prepare() {
  fixture="$fixtures/$1"
  mkdir -p "$fixture/source"
  mkdir -p "$fixture/source/deploy/libexec"
  cp deploy/libexec/production-cleanup.sh "$fixture/source/deploy/libexec/"
  printf '{"version":"3.50.0"}\n' >"$fixture/source/package.json"
  printf 'LUMINA_IMAGE=lumina-crm:%s\nLUMINA_OPS_IMAGE=lumina-crm-ops:%s\n' "$old" "$old" >"$fixture/compose.env"
  jq -cn --arg c "$old" '{commit:$c, currentImage:("lumina-crm:"+$c), operationsImage:("lumina-crm-ops:"+$c),
    version:"3.47.0", requestId:"previous"}' >"$fixture/last-success.json"
  printf '1\n' >"$fixture/count"
  printf 'lumina-crm:%s\n' "$old" >"$fixture/running"
}
expect() {
  local expected=$1 exit_code=0
  shift
  bash "$0" --run "$fixture" "$@" >"$fixture/test-output" 2>&1 || exit_code=$?
  if [[ "$expected" != "$exit_code" ]]; then cat "$fixture/test-output"; return 1; fi
}
events() { [[ "$(paste -sd, "$fixture/events")" == "$1" ]]; }
accepted() { [[ "$(jq -r '.commit' "$fixture/last-success.json")" == "$1" ]]; }

prepare build
expect 1 update build
events build
[[ ! -e "$fixture/request.json" ]]
accepted "$old"

prepare backup
expect 1 update backup
events build,migration-verify,backup
[[ ! -e "$fixture/request.json" ]]
accepted "$old"

prepare legacy-full-backup-volume
expect 1 update backup-capacity
events build,migration-verify
grep -Fq BACKUP_RETENTION_SLOTS_PROTECTED "$fixture/test-output"
[[ ! -e "$fixture/request.json" ]]
accepted "$old"

prepare transition-without-pin
printf '%s\n' "$new" >"$fixture/transition"
expect 1 update
events build,migration-verify
[[ ! -e "$fixture/request.json" ]]

prepare transition-missing-evidence
printf '%s\n' "$new" >"$fixture/transition"
touch "$fixture/pin"
expect 1 update backup-evidence
events build,migration-verify,backup
[[ ! -e "$fixture/request.json" ]]
accepted "$old"

prepare transition-success
printf '%s\n' "$new" >"$fixture/transition"
touch "$fixture/pin"
expect 0 update
events build,migration-verify,backup,stop,migrate,switch,cleanup
accepted "$new"
jq -e --arg commit "$new" '.preReleaseBackup | .mode=="local" and .operationsCommit==$commit and
 .result=="COMPLETE" and .validation=="authenticated-archives-only"' "$fixture"/request-*.json >/dev/null

prepare migration
expect 1 update migrate
events build,migration-verify,backup,stop,migrate
accepted "$old"
expect 1 resume busy
events build,migration-verify,backup,stop,migrate
expect 0 rollback
events build,migration-verify,backup,stop,migrate,switch
[[ ! -e "$fixture/request.json" ]]
accepted "$old"

prepare interrupted
expect 137 update signal-after-migration
events build,migration-verify,backup,stop,migrate
expect 1 rollback
events build,migration-verify,backup,stop,migrate
expect 1 resume edge
events build,migration-verify,backup,stop,migrate,switch
accepted "$old"
expect 0 resume
events build,migration-verify,backup,stop,migrate,switch,cleanup
[[ ! -e "$fixture/request.json" ]]
accepted "$new"
expect 0 update
events build,migration-verify,backup,stop,migrate,switch,cleanup

prepare cleanup-failure
expect 0 update cleanup
events build,migration-verify,backup,stop,migrate,switch,cleanup
accepted "$new"
[[ ! -e "$fixture/request.json" ]]
grep -Fq 'The release remains accepted.' "$fixture/test-output"
printf 'PASS Bash release ordering, no switch on upstream failure, rollback guard, interrupted migration, public read-back, idempotent repeat\n'
