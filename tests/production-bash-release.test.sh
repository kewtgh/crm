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
      'buildx du') printf '{"Size":"3GB","Reclaimable":true}\n'; return 0 ;;
      'buildx prune')
        if [[ "$phase" == prebuild ]]; then touch "$state/admitted"; return; fi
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
  df() { printf 'Avail Inodes\n%s 100000\n' "${space:-30000000000}"; }
  compose() {
    shift
    if [[ "$1" == stop ]]; then printf 'stop\n' >>"$events"; fi
    return 0
  }
  runtime() { printf '%s\n' 'postgres|image|running|healthy'; }
  running_images_match() { [[ $(cat "$state/running") == "$2" ]]; }
  build_images() {
    [[ -f "$state/admitted" ]] || exit 90
    printf 'build\n' >>"$events"
    [[ "$fault" != build ]] || die 'Injected build failure'
  }
  release_backup_capacity() {
    grep -Fqx "LUMINA_OPS_IMAGE=lumina-crm-ops:$new" "$1" || return 1
    if [[ "$fault" == backup-capacity ]]; then
      printf '%s\n' 'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_RETENTION_SLOTS_PROTECTED"}'
      return 1
    fi
    if [[ "$fault" == backup-timeout ]]; then
      printf '%s\n' 'BACKUP_CAPACITY={"status":"BLOCKED","code":"BACKUP_CONTAINER_TIMED_OUT","exitCode":124}'
      return 124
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
    [[ "$fault" != startup ]] || return 1
    sed -n 's/^LUMINA_IMAGE=//p' "$1" >"$state/running"
  }
  public_readiness() { [[ "$fault" != edge ]]; }
  isolated_node() {
    if [[ "$fault" == worker && "$*" == *evaluateProductionReleaseHealth* ]]; then
      cat >/dev/null
      return 1
    fi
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

# Exercise the production progress, classification, exit-code and retry paths.
build_fixture() (
  local_fault=$1
  source deploy/libexec/production-release.sh
  git() { printf 'fixture archive'; }
  sleep() {
    printf '%s\n' "$1" >>"$fixture/delays"
    SECONDS=$((SECONDS + $1))
    if [[ "$local_fault" == budget ]]; then SECONDS=$((SECONDS + 900)); fi
  }
  npm_failure() {
    printf '#7 [production-dependencies 1/1] RUN npm ci --omit=dev\n'
    printf '#7 0.1 npm error code EIDLETIMEOUT\n#7 0.2 npm error code %s\n' "$1"
    printf '#7 ERROR: process "/bin/sh -c npm ci --omit=dev" did not complete successfully\n'
    printf 'ERROR: failed to build: failed to solve: process "/bin/sh -c npm ci --omit=dev" did not complete successfully\n'
  }
  release_command() {
    local stage limit=$1 count
    while [[ "$1" != --target ]]; do shift; done
    stage=$2
    cat >/dev/null
    printf '%s %s\n' "$stage" "$limit" >>"$fixture/builds"
    count=$(grep -c "^$stage " "$fixture/builds")
    case "$local_fault:$stage:$count" in
      token:verification:1|budget:verification:1)
        printf 'ERROR: failed to build: failed to solve: failed to resolve source metadata: failed to fetch anonymous token: Get "https://auth.docker.io/token?access_token=fixture-secret": net/http: TLS handshake timeout\n'
        return 24 ;;
      registry:verification:1)
        printf 'ERROR: failed to build: failed to solve: failed to fetch oauth token: lookup auth.docker.io: Temporary failure in name resolution\n'
        return 24 ;;
      registry:verification:2)
        printf 'ERROR: failed to build: failed to solve: failed to copy: httpReadSeeker: failed open: unexpected status code https://registry-1.docker.io/v2/library/node/blobs/sha256:0123: 503 Service Unavailable\n'
        return 24 ;;
      npm:application:1) npm_failure EIDLETIMEOUT; return 26 ;;
      exhausted:application:*) npm_failure ECONNRESET; return 26 ;;
      integrity:application:1) npm_failure EINTEGRITY; return 28 ;;
      compile:verification:1)
        printf '#7 [verification 1/1] RUN private-fixture-token\n'
        printf '#7 0.1 Failed to compile. Fetch example EIDLETIMEOUT.\n'
        printf '#7 0.2 https://fixture-user:fixture-password@proxy.invalid/p?token=fixture-secret\n'
        printf '#7 0.3 Proxy-Authorization: Basic fixture-credential\n'
        printf 'ERROR: failed to build: failed to solve: process "/bin/sh -c npm run build:raw" failed\n'
        return 29 ;;
      test-failure:verification:1)
        printf '#7 0.2 npm error code EIDLETIMEOUT\n'
        printf 'ERROR: failed to build: failed to solve: process "/bin/sh -c npm run typecheck:raw && npm run test:contracts:raw" failed\n'
        return 30 ;;
      certificate:verification:1)
        printf 'ERROR: failed to build: failed to solve: failed to fetch anonymous token: x509: certificate signed by unknown authority\n'
        return 31 ;;
      auth:verification:1)
        printf 'ERROR: failed to build: failed to solve: failed to fetch oauth token: unexpected status from GET request: 401 Unauthorized\n'
        return 32 ;;
      timeout:verification:1) return 124 ;;
    esac
  }
  builder=fixture target=$new build_proxy= clean_env=() docker_env=()
  target_image=application target_ops=operations log="$fixture/build-private.log"
  touch "$log"
  record_build_image() { :; }
  build_images
)

expect_build() {
  local expected=$2 actual=0
  fixture="$fixtures/$1"
  mkdir -p "$fixture"
  build_fixture "$1" >"$fixture/build-console.log" 2>&1 || actual=$?
  if [[ "$actual" != "$expected" || "$(cut -d' ' -f1 "$fixture/builds" | paste -sd,)" != "$3" ]]; then
    cat "$fixture/build-console.log"
    return 1
  fi
}

expect_build token 0 verification,verification,application,operations
grep -Eq 'verification build failed \(attempt 1/3, exit 24, [0-9]+s, stage [0-9]+s\).*Docker registry TLS handshake timeout.*build-private.log' "$fixture/build-console.log"
if grep -Fq fixture-secret "$fixture/build-private.log"; then exit 1; fi
expect_build registry 0 verification,verification,verification,application,operations
grep -Fq 'Docker registry temporary DNS failure' "$fixture/build-console.log"
grep -Fq 'Docker registry HTTP 503' "$fixture/build-console.log"
[[ "$(paste -sd, "$fixture/delays")" == 2,5 ]]
[[ "$(awk 'NR == 3 { print $2 + 0 }' "$fixture/builds")" -le 883 ]]
expect_build npm 0 verification,application,application,operations
grep -Fq 'npm registry EIDLETIMEOUT' "$fixture/build-console.log"
expect_build exhausted 26 verification,application,application,application
grep -Fq 'npm registry ECONNRESET' "$fixture/build-console.log"
expect_build integrity 28 verification,application
grep -Fq 'npm dependency integrity check failed' "$fixture/build-console.log"
expect_build compile 29 verification
grep -Fqx '#7 [verification 1/1]' "$fixture/build-console.log"
grep -Fq 'application build failed' "$fixture/build-console.log"
grep -Fq 'private-fixture-token' "$fixture/build-private.log"
if grep -Fq 'private-fixture-token' "$fixture/build-console.log" ||
   grep -Eq 'fixture-(user|password|secret|credential)' "$fixture"/build-*.log; then exit 1; fi
expect_build test-failure 30 verification
grep -Fq 'candidate verification failed' "$fixture/build-console.log"
expect_build certificate 31 verification
grep -Fq 'certificate verification failed' "$fixture/build-console.log"
expect_build auth 32 verification
grep -Fq 'authorization failed' "$fixture/build-console.log"
expect_build timeout 124 verification
grep -Fq 'build reached its time limit' "$fixture/build-console.log"
expect_build budget 24 verification
grep -Fq 'exhausted its build time budget' "$fixture/build-console.log"

prepare() {
  fixture="$fixtures/$1"
  mkdir -p "$fixture/source"
  mkdir -p "$fixture/source/deploy/libexec"
  cp deploy/libexec/production-cleanup.sh "$fixture/source/deploy/libexec/"
  printf '\ncleanup_paths() { paths=("$state"); }\n' >>"$fixture/source/deploy/libexec/production-cleanup.sh"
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

prepare backup-admission-timeout
expect 124 update backup-timeout
events build,migration-verify
grep -Fq BACKUP_CONTAINER_TIMED_OUT "$fixture/test-output"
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

# Failure to start the candidate leaves the switch pending. An unhealthy
# worker after the switch must block acceptance without replaying migration.
prepare unhealthy
expect 1 update startup
events build,migration-verify,backup,stop,migrate,switch
accepted "$old"
[[ -f "$fixture/request.json" ]]
expect 1 resume worker
grep -Fq 'Application readiness or job health failed' "$fixture/test-output"
events build,migration-verify,backup,stop,migrate,switch,switch
accepted "$old"
[[ -f "$fixture/request.json" ]]
expect 0 resume
events build,migration-verify,backup,stop,migrate,switch,switch,cleanup
accepted "$new"
[[ ! -e "$fixture/request.json" ]]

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
jq -e '.status=="FAILED" and .phase=="postrelease" and .reason=="PRUNE_FAILED"' "$fixture/last-cleanup.json"
jq -e '.result=="SUCCESS" and .applicationAccepted and .requestArchived' "$fixture/latest.json"
events build,migration-verify,backup,stop,migrate,switch,cleanup
accepted "$new"
[[ ! -e "$fixture/request.json" ]]
grep -Fq 'The release remains accepted.' "$fixture/test-output"
printf 'PASS Bash release ordering, no switch on upstream failure, rollback guard, interrupted migration, public read-back, idempotent repeat\n'
