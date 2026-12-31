# Loaded from the target commit by deploy/production.sh with the CRM locks held.

# The target release owns this wrapper, including when sourced by an older entrypoint.
# Docker may read a pipe, but must never read from the operator's terminal.
release_command() (
  local limit=$1 child
  local timeout_options=(--kill-after=10s)
  if [[ "${release_trace_timeout:-}" == 1 ]]; then timeout_options+=(--verbose); fi
  shift
  set +m
  exec 6<&0
  if [[ -t 6 ]]; then exec 6</dev/null; fi
  # This asynchronous child is not a group leader. setsid execs the monitor
  # with the same PID in a session without a controlling terminal.
  env --default-signal=INT,QUIT,HUP,TERM setsid timeout "${timeout_options[@]}" "$limit" "$@" <&6 5>&- 6<&- 7>&- 8>&- 9>&- &
  child=$!
  exec 6<&-
  trap 'kill -TERM "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; exit 130' INT
  trap 'kill -TERM "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; exit 143' TERM
  trap 'kill -TERM "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; exit 129' HUP
  trap - EXIT
  if [[ -n "${release_step:-}" && -e /proc/self/fd/5 ]]; then
    (
      while kill -0 "$child" 2>/dev/null; do
        sleep 20 5>&-
        kill -0 "$child" 2>/dev/null || break
        printf 'CRM release: %s still running\n' "$release_step" >&5
      done
    ) </dev/null >/dev/null 2>/dev/null 7>&- 8>&- 9>&- &
    trap "kill $! 2>/dev/null || :" EXIT
  fi
  wait "$child"
)

docker() {
  local limit=60s release_step="${release_step:-}"
  if [[ "$1 ${2:-}" == "buildx prune" ]]; then limit=600s; release_step="BuildKit cleanup"; fi
  release_command "$limit" "${clean_env[@]}" "${docker_env[@]}" docker "$@"
}

compose() {
  local environment=$1
  shift
  docker compose --project-name lumina-crm --env-file "$environment" \
    -f "$source_dir/compose.production.yml" "$@"
}

durable_write() {
  local file=$1 temporary
  temporary=$(mktemp "$state/.write.XXXXXX")
  printf '%s\n' "$2" >"$temporary"
  chmod 0640 "$temporary"
  sync "$temporary"
  mv -fT -- "$temporary" "$file"
  sync "$state"
}

phase() { printf 'CRM release: %s\n' "$*"; }

build_progress() {
  awk '
    /^#[0-9]+ \[[-a-z0-9]+ [0-9]+\/[0-9]+\]/ {
      match($0, /^#[0-9]+ \[[-a-z0-9]+ [0-9]+\/[0-9]+\]/)
      print substr($0,1,RLENGTH); fflush(); next
    }
    /^#[0-9]+ (DONE [0-9.]+s|CACHED|exporting to docker image format|importing to docker)$/ {
      print; fflush()
    }'
}

redact_build_log() {
  awk '
    {
      line = $0; output = ""
      while (match(line, /[[:alpha:]][[:alnum:].+-]*:\/\/[^[:space:]"<>]+/)) {
        offset = RSTART; size = RLENGTH
        url = substr(line, offset, size)
        sub(/:\/\/[^\/?#]*@/, "://[redacted]@", url)
        sub(/\?.*$/, "?[redacted]", url)
        output = output substr(line, 1, offset - 1) url
        line = substr(line, offset + size)
      }
      line = output line
      if (match(tolower(line), /(proxy-)?authorization:[[:space:]]*(basic|bearer)[[:space:]]+[^[:space:]",;]+/))
        line = substr(line, 1, RSTART - 1) "Authorization: [redacted]" substr(line, RSTART + RLENGTH)
      print line; fflush()
    }'
}

build_failure() {
  awk '
    /^#[0-9]+ \[(node-toolchain|dependencies|production-dependencies) [0-9]+\/[0-9]+\] RUN / &&
      /npm (ci|pack|install --global)([[:space:]]|$)/ { install[$1] = 1 }
    /^#[0-9]+ [0-9.]+ npm (error|ERR!) code / && install[$1] { code[$1] = $6 }
    /^#[0-9]+ ERROR: process / && install[$1] { failed_install = $1 }
    /^ERROR: failed to (build|solve): / { summary = tolower($0) }
    END {
      npm = code[failed_install]
      if (summary ~ /x509:|certificate (signed by unknown authority|verify failed|has expired)|tls: bad certificate/ ||
          npm ~ /^(CERT_[A-Z_]+|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/)
        print "stop certificate verification failed"
      else if (summary ~ /insufficient_scope|pull access denied|unauthorized:|: (401|403|407)( |$)/ ||
               npm ~ /^(EAUTH|ENEEDAUTH|E401|E403|E407)$/)
        print "stop registry or proxy authorization failed"
      else if (npm == "EINTEGRITY") print "stop npm dependency integrity check failed"
      else if (summary ~ /process .*npm (ci|pack|install --global)( |\\)/ &&
               npm ~ /^(EIDLETIMEOUT|ECONNRESET|ETIMEDOUT|EAI_AGAIN|E408|E429|E500|E502|E503|E504)$/)
        print "retry npm registry " npm
      else if (summary !~ /process / && summary ~ /failed to (resolve source metadata|fetch (anonymous |oauth )?token)|unexpected status from (head|get) request|httpreadseeker: failed open:/) {
        if (summary ~ /tls handshake timeout/) print "retry Docker registry TLS handshake timeout"
        else if (summary ~ /connection reset by peer|econnreset/) print "retry Docker registry connection reset"
        else if (summary ~ /temporary (failure in name resolution|dns failure)|eai_again|server misbehaving/) print "retry Docker registry temporary DNS failure"
        else if (summary ~ /i\/o timeout|connection timed out/) print "retry Docker registry connection timeout"
        else if (match(summary, /: (408|429|500|502|503|504)( |$)/)) print "retry Docker registry HTTP " substr(summary, RSTART + 2, 3)
        else if (summary ~ /too many requests/) print "retry Docker registry HTTP 429"
        else print "stop Docker registry resolution failed"
      } else if (summary ~ /process .*npm run build:raw/) print "stop application build failed"
      else if (summary ~ /process .*npm run typecheck:raw/) print "stop candidate verification failed"
      else if (failed_install != "") print "stop npm dependency installation failed"
      else print "stop Docker build failed"
    }'
}

image_id() {
  local reference=$1 commit=$2 kind=${3:-}
  local fields id revision managed owner image_kind
  [[ "$reference" =~ ^[a-z0-9][a-z0-9./_-]*:$commit$ && "$commit" =~ ^[0-9a-f]{40}$ ]] || return 1
  fields=$(docker image inspect --format \
    '{{.Id}}|{{index .Config.Labels "org.opencontainers.image.revision"}}|{{index .Config.Labels "com.lumina.crm.managed"}}|{{index .Config.Labels "com.lumina.crm.repository"}}|{{with index .Config.Labels "com.lumina.crm.image-kind"}}{{.}}{{end}}' \
    "$reference" 2>>"$log") || return 1
  IFS='|' read -r id revision managed owner image_kind <<<"$fields"
  [[ "$id" =~ ^sha256:[0-9a-f]{64}$ && "$revision" == "$commit" && "$managed" == true &&
     "$owner" == kewtgh/crm && "$image_kind" == "$kind" ]] || return 1
  printf '%s\n' "$id"
}

runtime() {
  local environment=$1 service=$2 container
  container=$(compose "$environment" ps --quiet "$service" 2>>"$log") || return 1
  [[ "$container" =~ ^[0-9a-f]{12,64}$ ]] || return 1
  docker inspect --format \
    '{{.Config.Image}}|{{.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>>"$log"
}

running_images_match() {
  local environment=$1 image=$2 id=$3
  local web worker
  web=$(runtime "$environment" web) && worker=$(runtime "$environment" worker) &&
    [[ "$web" == "$image|$id|running|healthy" && "$worker" == "$web" ]]
}

compose_images() {
  awk -v web="$2" -v ops="$3" '
    /^LUMINA_IMAGE=/ { print "LUMINA_IMAGE=" web; web_lines++; next }
    /^LUMINA_OPS_IMAGE=/ { print "LUMINA_OPS_IMAGE=" ops; ops_lines++; next }
    { print }
    END { if (web_lines != 1 || ops_lines != 1) exit 1 }' "$1"
}

build_stage() {
  local stage=$1 attempt started=$SECONDS attempt_started remaining delay offset status classification
  local statuses
  shift
  for attempt in 1 2 3; do
    # The 900s stage budget includes backoff and release_command's 10s termination grace.
    remaining=$((900 - (SECONDS - started) - 10))
    offset=$(stat -c %s -- "$log") || return 1
    attempt_started=$SECONDS
    phase "Building $stage (attempt $attempt/3)"
    # Only the selected Git tree is sent. Host state, Git config and secrets are outside this context.
    if git archive "$target" | release_step="Building $stage (attempt $attempt/3)" \
      release_command "${remaining}s" "${clean_env[@]}" "${docker_env[@]}" "$@" 2>&1 |
      redact_build_log | tee -a -- "$log" | build_progress; then
      phase "$stage build finished in $((SECONDS - started))s (attempt $attempt/3)"
      return 0
    else
      statuses=("${PIPESTATUS[@]}")
    fi
    status=${statuses[1]}
    classification='stop build output or Git archive failed'
    if (( statuses[2] == 0 && statuses[3] == 0 && statuses[4] == 0 &&
          (statuses[0] == 0 || (statuses[0] == 141 && status != 0)) && status != 0 )); then
      case "$status" in
        124|137) classification='stop build reached its time limit or was killed' ;;
        129|130|143) classification='stop build was interrupted' ;;
        *) classification=$(tail -c "+$((offset + 1))" -- "$log" | build_failure) || return "$status" ;;
      esac
    fi
    phase "$stage build failed (attempt $attempt/3, exit $status, $((SECONDS - attempt_started))s, stage $((SECONDS - started))s) | ${classification#* } | log $log" >&2
    if (( status == 0 )); then status=1; fi
    delay=$((attempt == 1 ? 2 : 5))
    if [[ "$classification" != 'retry '* ]] || (( attempt == 3 || SECONDS - started + delay + 10 >= 900 )); then
      phase 'Build stopped before backup, migration or application switch.' >&2
      return "$status"
    fi
    phase "Retrying $stage in ${delay}s using the existing build cache."
    sleep "$delay" || return "$?"
    if (( SECONDS - started + 10 >= 900 )); then
      phase "$stage exhausted its build time budget during backoff." >&2
      return "$status"
    fi
  done
}

record_build_image() {
  local kind=$1 ref=$target_image id record
  [[ "$kind" != operations ]] || ref=$target_ops
  id=$(image_id "$ref" "$target" "${kind#application}") || return 1
  record=$(jq -cn --arg id "$id" --arg ref "$ref" --arg kind "$kind" --arg sha "$target" \
    --arg request "$request_id" --arg deployment "$deployment_id" \
    '{id:$id,ref:$ref,kind:$kind,commit:$sha,request:$request,deployment:$deployment,
      owner:"kewtgh/crm",purpose:"build",imported:(now|floor)}') || return 1
  durable_write "$state/artifact-${id#sha256:}.json" "$record"
}

build_images() {
  local stage options
  local proxy_environment=() proxy_arguments=()
  if [[ -n "$build_proxy" ]]; then
    proxy_environment=("HTTP_PROXY=$build_proxy" "HTTPS_PROXY=$build_proxy" "http_proxy=$build_proxy" "https_proxy=$build_proxy")
    proxy_arguments=(--build-arg HTTP_PROXY --build-arg HTTPS_PROXY --build-arg http_proxy --build-arg https_proxy)
  fi
  for stage in verification application operations; do
    case "$stage" in
      verification) options=(--output type=cacheonly) ;;
      # The classic Docker image store accepts a single image on --load.
      application) options=(--provenance=false --load --tag "$target_image") ;;
      operations) options=(--provenance=false --load --tag "$target_ops") ;;
    esac
    build_stage "$stage" "${proxy_environment[@]}" \
      docker buildx build --progress=plain --builder "$builder" --target "$stage" \
      --build-arg "LUMINA_VCS_REF=$target" "${proxy_arguments[@]}" "${options[@]}" - || return "$?"
    if [[ "$stage" != verification ]]; then record_build_image "$stage" || return 1; fi
  done
}

isolated_node() (
  local input=$1 image=$2
  shift 2
  local flags=()
  case "$input" in
    pipe) [[ -p /dev/stdin ]] || return 1; flags=(-i) ;;
    none) exec </dev/null ;;
    *) return 1 ;;
  esac
  docker run --rm "${flags[@]}" --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --entrypoint node "$image" "$@" 2>>"$log"
)

image_schema() {
  isolated_node none "$1" --input-type=module -e '
    import { readFileSync, readdirSync } from "node:fs";
    import { createHash } from "node:crypto";
    import { schemaEvidence } from "./scripts/lib/deployment-schema.mjs";
    const root = "/app/db/migrations";
    const files = readdirSync(root).filter(name => name.endsWith(".sql")).sort();
    const count = process.argv[1] === undefined ? files.length : Number(process.argv[1]);
    if (!Number.isSafeInteger(count) || count < 1 || count > files.length) process.exit(1);
    console.log(JSON.stringify(schemaEvidence(files.slice(0, count).map(name => ({
      name, checksum: createHash("sha256").update(readFileSync(root + "/" + name)).digest("hex"),
    })))));
  ' "${@:2}" | jq -ceS 'select((.digest | test("^[0-9a-f]{64}$")) and .count >= 1)'
}

database_schema() {
  compose "$1" --profile ops run -T --interactive=false --name lumina-crm-release-schema-evidence \
    --rm --no-deps --pull never migrate schema-evidence </dev/null 2>>"$log" |
    sed -n 's/^SCHEMA_EVIDENCE=//p' |
    jq -cseS 'select(length == 1) | .[0] | select((.digest | test("^[0-9a-f]{64}$")) and .count >= 1)'
}

readiness() {
  local response
  response=$(curl -q --noproxy '*' --max-time 15 --max-filesize 65536 --silent --show-error \
    --write-out '\n%{http_code}' 'http://127.0.0.1:3200/api/health?mode=ready' 2>>"$log") || return 1
  [[ ${response##*$'\n'} == 200 || ${response##*$'\n'} == 503 ]] || return 1
  jq -ce --arg version "$1" 'select(.version == $version and (.status == "ok" or .status == "degraded")) | {checks, metrics}' \
    <<<"${response%$'\n'*}"
}

public_readiness() {
  local hostname response
  hostname=$(sed -n 's/^LUMINA_PUBLIC_HOSTNAME=//p' "$next_env")
  [[ "$hostname" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$ && ${#hostname} -le 253 ]] || return 1
  response=$(curl -q --noproxy '*' --proto '=https' --silent --show-error --fail --max-filesize 65536 \
    --retry 5 --retry-connrefused --retry-max-time 30 --max-time 5 \
    --write-out '\n%{http_code}' "https://$hostname/api/health" 2>>"$log") || return 1
  [[ ${response##*$'\n'} == 200 ]] || return 1
  jq -e --arg version "$target_version" '.status == "ok" and .version == $version' \
    <<<"${response%$'\n'*}" >/dev/null
}

one_off() {
  local environment=$1 service=$2 limit=$3
  shift 3
  local command=("$@") run_environment=()
  # Overrides already name the entrypoint command. Restore accepts a filename after its command.
  if [[ "$service" == restore-test ]] && (($#)); then command=(restore-test "$@"); fi
  if [[ "$service" == restore-test && -n "${restore_expected_cluster:-}" ]]; then
    [[ "$restore_expected_cluster" =~ ^[0-9]+$ ]] || return 1
    run_environment=(--env "RESTORE_EXPECTED_CLUSTER=$restore_expected_cluster")
  fi
  if [[ "$service" == backup ]]; then
    if [[ "${backup_transition:-}" == 1 ]]; then run_environment+=(--env BACKUP_TRANSITION_LOCAL_ONLY=1); fi
    if [[ "${backup_protected:-}" == 1 ]]; then run_environment+=(--env BACKUP_PROTECT_SET=1); fi
    if [[ -n "${backup_request:-}" ]]; then run_environment+=(--env "BACKUP_PROTECTION_REQUEST=$backup_request"); fi
    if [[ -n "${backup_evidence:-}" ]]; then run_environment+=(--volume "$backup_evidence:/run/lumina-backup-evidence.json:ro"); fi
  fi
  release_step="$service" release_command "$limit" "${clean_env[@]}" "${docker_env[@]}" docker compose --project-name lumina-crm \
    --env-file "$environment" -f "$source_dir/compose.production.yml" --profile ops run \
    -T --interactive=false --name "lumina-crm-release-$service" --rm --no-deps --pull never "${run_environment[@]}" \
    "$service" "${command[@]}" </dev/null >>"$log" 2>&1
}

release_backup_capacity() (
  source "$source_dir/deploy/libexec/postgres-maintenance.sh"
  local envfile=$1 id volume
  id=$(postgres_container "$envfile") && volume=$(postgres_data_volume) &&
    [[ "$(postgres_identity "$id")" == *"|running|healthy|volume:$volume" ]] || {
    backup_capacity_blocked BACKUP_MAINTENANCE_CONTEXT_UNVERIFIED "$?"; return "$?"
  }
  # The candidate can inspect the mounted backup store before the old accepted image writes.
  backup_control reconcile 1 0 && backup_control check 1 0
)

wait_for_application() {
  release_step='Waiting for Web and Worker' release_command 265s "${clean_env[@]}" "${docker_env[@]}" docker compose --project-name lumina-crm \
    --env-file "$1" -f "$source_dir/compose.production.yml" up -d \
    --no-deps --no-build --pull never --wait --wait-timeout 240 web worker </dev/null >>"$log" 2>&1
}

set_stage() {
  journal=$(jq -ce --arg stage "$1" '.stage = $stage' <<<"$journal")
  durable_write "$pending" "$journal"
}

finish_release() {
  local result=$1 status
  status=$(jq -ce --arg result "$result" --arg archived "$state/request-$deployment_id.json" \
    --arg finished "$(date -u +%FT%TZ)" '
    del(.previousAccepted, .baseline, .schemaBefore) + {
      result:$result, applicationResult:$result, stage:"finished", finishedAt:$finished,
      applicationAccepted:($result == "SUCCESS"), finalizationComplete:true, requestArchived:true,
      requestArchivePath:$archived
    }' <<<"$journal")
  durable_write "$state/$deployment_id.json" "$status"
  durable_write "$state/latest.json" "$status"
  [[ ! -e "$state/request-$deployment_id.json" ]] || die 'A request archive already exists.'
  mv -T -- "$pending" "$state/request-$deployment_id.json"
  sync "$state"
}

run_release_cleanup() (
  trap - ERR EXIT
  source "$source_dir/deploy/libexec/production-cleanup.sh" || exit 1
  if [[ -n ${log:-} ]]; then
    cleanup_release "$@" 2>&1 | tee -a -- "$log"
  else
    cleanup_release "$@"
  fi
)

release() {
  exec 5>&2
  trap 'rc=$?; if [[ -n "${prev_env:-}" ]]; then rm -f -- "$prev_env" "${next_env:-$prev_env}"; fi; printf "CRM release: exit %d after %ds\n" "$rc" "$SECONDS" >&5' EXIT
  local previous journal='' request_id deployment_id log started
  local accepted="$state/last-success.json" compose_env="$state/compose.env"
  local prev_commit prev_image prev_ops prev_id target_image target_ops target_id target_ops_id target_version
  local prior_schema target_schema db_before observed prefix baseline applied final health receipt
  local active stage configuration configuration_digest backup_running pre_release_backup=null transition_sha backup_result backup_offset backup_set_id
  if [[ "$action" == resume || "$action" == rollback ]]; then
    journal=$(jq -ce 'select(.entrypoint == "bash" and .mode == "deploy" and (.stage | IN("migration","switch","accept")))' "$pending")
    previous=$(jq -ce '.previousAccepted' <<<"$journal")
    deployment_id=$(jq -er '.deploymentId | select(test("^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$"))' <<<"$journal")
    request_id=$(jq -er '.requestId | select(test("^[0-9a-f-]{36}$"))' <<<"$journal")
  else
    previous=$(jq -ce 'select(type == "object")' "$accepted")
    request_id=$(cat /proc/sys/kernel/random/uuid)
    deployment_id="$(date -u +%Y%m%dT%H%M%SZ)-${request_id:0:8}"
    if [[ -e "$state/latest.json" ]]; then
      jq -e '.result | IN("SUCCESS","FAILED","FAILED_ROLLED_BACK","RECOVERED","ROLLBACK_OK")' "$state/latest.json" >/dev/null ||
        die 'The previous deployment requires reconciliation before a new release.'
    fi
  fi
  mkdir -p -- "$log_root"
  log="$log_root/$deployment_id.log"
  [[ ! -L "$log" ]] || die 'The release log is redirected.'
  touch "$log"
  phase "Log $log"
  trap 'printf "CRM release stopped. Check status and the private log.\n" >&2' ERR

  prev_commit=$(jq -er '.commit' <<<"$previous")
  prev_image=$(jq -er '.currentImage' <<<"$previous")
  prev_ops=$(jq -er '.operationsImage' <<<"$previous")
  prev_id=$(image_id "$prev_image" "$prev_commit") || die 'The accepted application image could not be verified.'
  image_id "$prev_ops" "$prev_commit" operations >/dev/null || die 'The accepted operations image could not be verified.'
  if [[ -z "$journal" ]]; then
    configuration=$(compose_images "$compose_env" "$prev_image" "$prev_ops")
    [[ "$configuration" == "$(cat "$compose_env")" ]] || die 'The current Compose environment disagrees with the accepted release.'
    running_images_match "$compose_env" "$prev_image" "$prev_id" ||
      die 'The running Web and Worker disagree with the accepted release.'
    if [[ "$prev_commit" == "$target" ]]; then phase "$target is already accepted and running."; return; fi
  fi

  # Neither operation may start while a previous client left its one-off container behind.
  active=$(docker ps -a --filter 'name=^/lumina-crm-release-' --format '{{.Names}}')
  [[ -z "$active" ]] || die 'An earlier Compose operation still exists. Inspect it before resuming.'
  backup_running=$(compose "$compose_env" --profile ops ps --all --status running --quiet backup restore-test)
  [[ -z "$backup_running" ]] || die 'A scheduled CRM backup or restore test is already running.'
  [[ "$(runtime "$compose_env" postgres)" == *'|running|healthy' ]] ||
    die 'The existing PostgreSQL container is unavailable. Deployment does not recreate PostgreSQL.'

  target_image="${prev_image%:*}:$target"
  target_ops="${prev_ops%:*}:$target"
  target_version=$(jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+([+-][a-zA-Z0-9.+-]+)?$"))' "$source_dir/package.json")
  if [[ -z "$journal" ]]; then
    run_release_cleanup prebuild || die 'Storage admission failed before build. Inspect cleanup-status.'
    build_images
  fi
  phase 'Verifying imported application and operations image identities'
  target_id=$(image_id "$target_image" "$target") || die 'The target application image could not be verified.'
  target_ops_id=$(image_id "$target_ops" "$target" operations) || die 'The target operations image could not be verified.'
  if [[ -n "$journal" ]]; then
    jq -e --arg target "$target" --arg image "$target_id" --arg ops "$target_ops_id" \
      --arg prev "$prev_id" --arg version "$target_version" '
      .targetCommit == $target and .targetImageId == $image and .targetOpsId == $ops and
      .previousImageId == $prev and .applicationVersion == $version' <<<"$journal" >/dev/null ||
      die 'The deployment images changed after the release was interrupted.'
  fi

  prev_env=$(mktemp "$state/.previous.XXXXXX")
  next_env=$(mktemp "$state/.candidate.XXXXXX")
  compose_images "$compose_env" "$prev_image" "$prev_ops" >"$prev_env"
  compose_images "$compose_env" "$target_image" "$target_ops" >"$next_env"
  configuration_digest=$(sha256sum "$prev_env"); configuration_digest=${configuration_digest%% *}
  phase 'Checking image and PostgreSQL schema evidence'
  prior_schema=$(image_schema "$prev_id")
  target_schema=$(image_schema "$target_id")

  if [[ -z "$journal" ]]; then
    phase 'Verifying migration manifest and pre-release facts'
    one_off "$next_env" migration-verify 60s || die 'The candidate migration manifest failed.'
    db_before=$(database_schema "$next_env")
    [[ "$db_before" == "$prior_schema" ]] || die 'The existing database does not match the accepted image schema.'
    prefix=$(image_schema "$target_id" "$(jq -r '.count' <<<"$db_before")") ||
      die 'The candidate migration history does not include the accepted schema.'
    [[ "$prefix" == "$db_before" ]] || die 'Published migration history is not an exact prefix of the candidate.'
    baseline=$(readiness "$(jq -er '.version' <<<"$previous")")
    release_backup_capacity "$next_env" || {
      local backup_admission_rc=$?
      phase 'Backup admission failed. Inspect BACKUP_CAPACITY before retrying.' >&2
      return "$backup_admission_rc"
    }
    transition_sha=$(setting LUMINA_LOCAL_BACKUP_TRANSITION_SHA) || die 'Invalid local backup transition setting.'
    [[ -z "$transition_sha" || "$transition_sha" =~ ^[0-9a-f]{40}$ ]] || die 'The backup transition requires a full SHA.'
    if [[ "$transition_sha" == "$target" ]]; then
      [[ "$action" == update && "${pin:-}" == "$target" ]] || die 'Run update with the explicitly reviewed backup transition SHA.'
      if git cat-file -e "$prev_commit:scripts/lib/backup-policy.mjs" 2>/dev/null &&
         git show "$prev_commit:scripts/lib/backup-policy.mjs" | grep '^export function backupMode(' >/dev/null; then
        die 'The accepted Operations already supports local backup. Remove the transition setting.'
      fi
      phase "Backing up with reviewed candidate Operations $target $target_ops_id in explicit local mode"
      backup_offset=$(stat -c %s -- "$log")
      backup_transition=1 backup_request=$request_id one_off "$next_env" backup 3600s || die 'Transition backup failed; no migration or switch was started.'
      backup_result=$(tail -c "+$((backup_offset + 1))" -- "$log")
      grep -Fxq 'BACKUP_MODE=local' <<<"$backup_result" &&
        grep -Fxq 'BACKUP_TRANSITION_CHECK=authenticated-archives-only' <<<"$backup_result" || die 'Transition backup evidence is missing.'
      backup_set_id=$(sed -n 's/^BACKUP_SET_ID=\([a-f0-9-]\{36\}\)$/\1/p' <<<"$backup_result")
      [[ "$backup_set_id" =~ ^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$ ]] || die 'Transition backup set identity is missing or ambiguous.'
      backup_result=$(sed -n 's/^BACKUP_FILE=\(lumina-crm-[0-9]\{8\}T[0-9]\{6\}Z\.dump\.enc\)$/\1/p' <<<"$backup_result")
      [[ "$backup_result" =~ ^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$ ]] || die 'Transition backup filename evidence is missing or ambiguous.'
      pre_release_backup=$(jq -cn --arg file "$backup_result" --arg commit "$target" --arg image "$target_ops_id" --arg set "$backup_set_id" \
        '{file:$file, backupSetId:$set, operationsCommit:$commit, operationsImageId:$image, mode:"local", validation:"authenticated-archives-only", result:"COMPLETE"}')
      phase "Local backup set $backup_result persisted and archive-verified. Full database restore remains a separate check."
    else
      phase 'Backing up PostgreSQL with the accepted operations image'
      one_off "$prev_env" backup 3600s || die 'Backup failed; the migration and application switch were not started.'
    fi
    started=$(date -u +%FT%TZ)
    journal=$(jq -cn --arg request "$request_id" --arg deployment "$deployment_id" --arg source "$source_dir" \
      --arg target "$target" --arg version "$target_version" --arg image "$target_image" --arg id "$target_id" \
      --arg ops "$target_ops_id" --arg previousId "$prev_id" --arg started "$started" --arg log "$log" \
      --arg configuration "$configuration_digest" --argjson backup "$pre_release_backup" \
      --argjson previous "$previous" --argjson baseline "$baseline" --argjson schema "$db_before" '{
      entrypoint:"bash", mode:"deploy", requestId:$request, deploymentId:$deployment, sourceRoot:$source,
      previousAccepted:$previous, previousCommit:$previous.commit, previousImageId:$previousId, schemaBefore:$schema,
      targetCommit:$target, applicationVersion:$version, targetImage:$image,
      targetImageId:$id, targetOpsId:$ops, baseline:$baseline, startedAt:$started, logPath:$log,
      composeEnvironmentDigest:$configuration, preReleaseBackup:$backup
    }')
    set_stage migration
  fi
  [[ $(jq -r '.composeEnvironmentDigest' <<<"$journal") == "$configuration_digest" ]] ||
    die 'The accepted Compose settings changed after the release was interrupted.'

  observed=$(database_schema "$next_env")
  stage=$(jq -r '.stage' <<<"$journal")
  if [[ "$action" == rollback ]]; then
    [[ $(jq -er '.requestId // ""' "$accepted" 2>/dev/null || true) != "$request_id" ]] ||
      die 'The candidate was already accepted. Use resume to finish publishing its receipt.'
    [[ "$observed" == "$prior_schema" ]] ||
      die 'Rollback is unsafe: the database no longer exactly matches the previous application.'
    phase 'Restoring the previous accepted Web and Worker'
    wait_for_application "$prev_env" && running_images_match "$prev_env" "$prev_image" "$prev_id" ||
      die 'The previous application did not become healthy.'
    durable_write "$compose_env" "$(cat "$prev_env")"
    finish_release FAILED_ROLLED_BACK
    return
  fi

  if [[ "$stage" == migration ]]; then
    if [[ "$observed" != "$target_schema" ]]; then
      applied=$(jq -r '.count' <<<"$observed")
      [[ "$applied" -ge $(jq -r '.schemaBefore.count' <<<"$journal") ]] ||
        die 'The database lost previously accepted migrations.'
      prefix=$(image_schema "$target_id" "$applied")
      [[ "$observed" == "$prefix" ]] || die 'The database is not a verified prefix of the pending release.'
      # Only schema-changing releases need this downtime. Stopped containers remain stopped
      # across a Docker restart, while the application unit also honors request.json.
      phase 'Stopping Web and Worker for forward migrations'
      compose "$prev_env" stop web worker >>"$log" 2>&1
      phase 'Applying forward-only migrations'
      one_off "$next_env" migrate 900s ||
        die 'Migration failed or its outcome is uncertain. Web and Worker were not switched. Inspect status before resuming.'
      observed=$(database_schema "$next_env")
    fi
    [[ "$observed" == "$target_schema" ]] || die 'The database does not match the candidate. Application switch refused.'
    set_stage switch
    stage=switch
  fi
  [[ "$observed" == "$target_schema" ]] || die 'The database changed after migration. Application switch refused.'
  if [[ "$stage" == switch ]] || ! running_images_match "$next_env" "$target_image" "$target_id"; then
    phase 'Starting the candidate Web and Worker'
    wait_for_application "$next_env" || die 'Compose did not confirm a healthy candidate. Inspect status before resuming.'
    set_stage accept
  fi
  running_images_match "$next_env" "$target_image" "$target_id" ||
    die 'The candidate Web and Worker do not match their verified image ID and health.'
  final=$(readiness "$target_version")
  baseline=$(jq -ce '.baseline' <<<"$journal")
  phase 'Checking service readiness, job health and public HTTPS'
  health=$(jq -cn --argjson baseline "$baseline" --argjson final "$final" '{baseline:$baseline, final:$final}' |
    isolated_node pipe "$target_id" --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { evaluateProductionReleaseHealth } from "./scripts/lib/production-release-health.mjs";
      console.log(JSON.stringify(evaluateProductionReleaseHealth(JSON.parse(readFileSync(0, "utf8")))));
    ') || die 'Application readiness or job health failed.'
  public_readiness || die 'Public HTTPS acceptance failed. Use resume after the edge is reachable.'

  receipt=$(jq -ce --arg request "$request_id" --arg commit "$target" \
    'select(.requestId == $request and .commit == $commit)' "$accepted" || true)
  if [[ -z "$receipt" ]]; then
    receipt=$(jq -c --arg ops "$target_ops" --arg acceptedAt "$(date -u +%FT%TZ)" --argjson health "$health" '
      {deploymentId, request:{requestId,mode}, previousAccepted, acceptedAt:$acceptedAt, releaseHealth:$health,
       target:{commit:.targetCommit,version:.applicationVersion,currentImage:.targetImage,operationsImage:$ops}}' <<<"$journal" |
      isolated_node pipe "$target_id" --input-type=module -e '
        import { readFileSync } from "node:fs";
        import { createAcceptedRelease } from "./scripts/lib/production-deploy-workflow.mjs";
        console.log(JSON.stringify(createAcceptedRelease(JSON.parse(readFileSync(0, "utf8")))));
      ')
  fi
  durable_write "$compose_env" "$(cat "$next_env")"
  durable_write "$accepted" "$receipt"
  finish_release SUCCESS
  phase "Accepted $target after database, runtime and public health read-back."
  local cleanup_exit=0
  run_release_cleanup postrelease || cleanup_exit=$?
  if (( cleanup_exit )); then
    printf 'CRM release: WARNING: cleanup did not complete. The release remains accepted. Cleanup exit=%s. Check status and deployment log for %s.\n' "$cleanup_exit" "$deployment_id" >&2
  fi
}
