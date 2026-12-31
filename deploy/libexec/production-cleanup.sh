# Sourced by the release library after the entrypoint verifies the daemon, builder and locks.

cleanup_note() { printf 'CRM cleanup: %s\n' "$*"; }

cleanup_success() {
  local record=$1 id=$2 archive="$state/request-$2.json"
  [[ -f "$record" && ! -L "$record" && -f "$archive" && ! -L "$archive" ]] || return 1
  jq -cer --arg id "$id" --slurpfile archive "$archive" '
    select(.entrypoint == "bash" and .mode == "deploy" and .deploymentId == $id and
      .result == "SUCCESS" and .applicationAccepted == true and
      .finalizationComplete == true and .requestArchived == true and
      (.requestId | test("^[0-9a-f-]{36}$")) and (.targetCommit | test("^[0-9a-f]{40}$")) and
      (.targetImageId | test("^sha256:[0-9a-f]{64}$")) and (.targetOpsId | test("^sha256:[0-9a-f]{64}$")))
    | . as $release
    | select(($archive | length) == 1 and
      ($archive[0] | .entrypoint == "bash" and .mode == "deploy" and .deploymentId == $id and
        .requestId == $release.requestId and .targetCommit == $release.targetCommit and
        .targetImage == $release.targetImage and .targetImageId == $release.targetImageId and
        .targetOpsId == $release.targetOpsId))
    | [.targetCommit, .targetImage, .targetImageId, .targetOpsId] | @tsv
  ' "$record" 2>/dev/null
}

cleanup_container_images() {
  local containers ids entry name count=0
  local -a containers_to_inspect
  containers=$(docker container ls --all --quiet --no-trunc 2>/dev/null) || return 1
  [[ -n "$containers" ]] || return 0
  mapfile -t containers_to_inspect <<<"$containers"
  for entry in "${containers_to_inspect[@]}"; do
    [[ "$entry" =~ ^[0-9a-f]{64}$ ]] || return 1
  done
  ids=$(docker container inspect --format '{{.Image}}|{{.Name}}' "${containers_to_inspect[@]}" 2>/dev/null) || return 1
  while IFS='|' read -r entry name; do
    [[ "$entry" =~ ^sha256:[0-9a-f]{64}$ && "$name" == /* && "$name" != /lumina-crm-release-* ]] || return 1
    referenced_images[$entry]=1
    count=$((count + 1))
  done <<<"$ids"
  [[ "$count" == "${#containers_to_inspect[@]}" ]]
}

cleanup_image_pair() {
  local commit=$1 app=$2 app_id=$3 ops_id=$4
  local ops="lumina-crm-ops:$commit"
  [[ "$app" == "lumina-crm:$commit" && "$app_id" != "$ops_id" ]] || return 1
  docker image inspect "$app" "$ops" 2>/dev/null |
    jq -er --arg commit "$commit" --arg app "$app" --arg ops "$ops" --arg aid "$app_id" --arg oid "$ops_id" '
      def valid($ref; $id; $kind):
        .Id == $id and ((.RepoTags // []) | index($ref) != null) and
        (.Config.Labels | .["com.lumina.crm.managed"] == "true" and
          .["com.lumina.crm.repository"] == "kewtgh/crm" and
          .["org.opencontainers.image.revision"] == $commit and
          (.["com.lumina.crm.image-kind"] // "application") == $kind);
      def exclusive($ref):
        .RepoTags == [$ref] and
        all((.RepoDigests // [])[]; test("^(docker[.]io/library/)?"+($ref|split(":")[0])+"@sha256:[a-f0-9]{64}$"));
      select(length == 2 and (.[0] | valid($app; $aid; "application")) and
        (.[1] | valid($ops; $oid; "operations"))) |
      if (.[0] | exclusive($app)) and (.[1] | exclusive($ops)) then "exclusive" else "shared" end'
}

cleanup_images() {
  local rank=0 id commit app app_id ops_id pair refs ref
  local -A referenced_images=() accepted_ids=() seen=() available=()
  if ! cleanup_container_images; then
    cleanup_note 'WARNING: container inventory could not be verified. Image cleanup skipped.'
    return 1
  fi
  if ! refs=$(docker image ls --filter label=com.lumina.crm.repository=kewtgh/crm \
    --format '{{.Repository}}:{{.Tag}}' 2>/dev/null); then
    cleanup_note 'WARNING: image inventory could not be read. Image cleanup skipped.'
    return 1
  fi
  while read -r ref; do
    if [[ "$ref" =~ ^lumina-crm(-ops)?:[0-9a-f]{40}$ ]]; then available[$ref]=1; fi
  done <<<"$refs"
  for id in "${completed_ids[@]}"; do
    IFS=$'\t' read -r commit app app_id ops_id <<<"${completed[$id]}"
    accepted_ids[$app_id]=1
    accepted_ids[$ops_id]=1
    [[ -z "${seen[$commit]:-}" && -n "${available[lumina-crm:$commit]:-}" &&
       -n "${available[lumina-crm-ops:$commit]:-}" ]] || continue
    # Count only complete pairs whose identities still match their accepted deployment.
    pair=$(cleanup_image_pair "$commit" "$app" "$app_id" "$ops_id") || continue
    seen[$commit]=1
    rank=$((rank + 1))
    if (( rank <= keep )) || [[ "$commit" == "${target:-${head:-}}" || "$commit" == "$current_commit" || "$commit" == "$rollback_commit" ||
      "$pair" != exclusive || -n "${referenced_images[$app_id]:-}${referenced_images[$ops_id]:-}" ]]; then
      local protection=RETENTION
      if [[ "$pair" != exclusive ]]; then protection=SHARED; fi
      if [[ "$commit" == "$current_commit" || "$commit" == "$rollback_commit" || "$commit" == "${target:-${head:-}}" ]]; then protection=DEPLOYMENT; fi
      if [[ -n "${referenced_images[$app_id]:-}${referenced_images[$ops_id]:-}" ]]; then protection=CONTAINER; fi
      events_recorded+=("image $app_id $protection" "image $ops_id $protection")
      cleanup_note "Protected commit=$commit rank=$rank tags=$pair references=${referenced_images[$app_id]:-0}/${referenced_images[$ops_id]:-0}"
      continue
    fi
    cleanup_note "Eligible $app_id $ops_id commit=$commit"
    (( preview )) && continue
    cleanup_container_images && [[ -z "${referenced_images[$app_id]:-}${referenced_images[$ops_id]:-}" ]] &&
      [[ "$(cleanup_image_pair "$commit" "$app" "$app_id" "$ops_id")" == exclusive ]] || return 1
    cleanup_note "Removing accepted application and operations images for $commit"
    # IDs bind deletion to inspected content. Docker also checks container references at removal.
    cleanup_remove "$app_id" "$ops_id" || return 1
    removed_pairs=$((removed_pairs + 1))
  done
  cleanup_orphans
}

cleanup_logs() {
  [[ -d "$log_root" ]] || return 0
  [[ "$(realpath -e -- "$log_root")" == "$log_root" ]] || return 1
  local -a logs=("$log_root"/*.log)
  local i file id age rank=0 now
  now=$(date +%s) || return 1
  for ((i=${#logs[@]}-1; i>=0; i--)); do
    file=${logs[i]}
    id=${file##*/}; id=${id%.log}
    [[ "$id" =~ $deployment_id_pattern && -f "$file" && ! -L "$file" ]] || continue
    rank=$((rank + 1))
    [[ "$rank" -gt 20 && -O "$file" && -n "${completed[$id]:-}" &&
      "$id" != "$current_deployment" && "$id" != "$rollback_deployment" && "$id" != "$latest_deployment" ]] || continue
    age=$(stat -c %Y -- "$file") || return 1
    if (( now - age > 30 * 86400 )); then
      (( preview )) && continue
      rm -- "$file" || return 1
      removed_logs=$((removed_logs + 1))
    fi
  done
}

cleanup_single() {
  local id=$1 proof=$state/artifact-${1#sha256:}.json purpose=build data sha
  if [[ ! -e $proof ]]; then
    proof=$state/retire-${1#sha256:}.json
    purpose=retire
  fi
  [[ -f "$proof" && ! -L "$proof" && -O "$proof" && "$(stat -c %a "$proof")" =~ ^6[04]0$ ]] || return 1
  data=$(docker image inspect "$id") || return 1
  sha=$(jq -er --arg id "$id" --arg purpose "$purpose" --argjson hours "$hours" --slurpfile p "$proof" '
    select(length==1 and ($p|length)==1) | .[0] | $p[0] as $a |
    select($a.id==$id and .Id==$id and $a.owner=="kewtgh/crm" and $a.purpose==$purpose and
      ($a.commit|test("^[0-9a-f]{40}$")) and ($a.kind|IN("application","operations")) and
      $a.imported <= (now-3600*$hours) and ($a.imported|type)=="number" and
      (if $purpose=="retire" then $a.noRecovery==true else ($a.request|test("^[0-9a-f-]{36}$")) end)) |
    (if $a.kind=="application" then "lumina-crm" else "lumina-crm-ops" end) as $repo |
    select($a.ref==($repo+":"+$a.commit) and
      (.Config.Labels | .["com.lumina.crm.managed"]=="true" and .["com.lumina.crm.repository"]=="kewtgh/crm" and
       .["org.opencontainers.image.revision"]==$a.commit and (.["com.lumina.crm.image-kind"]//"application")==$a.kind) and
      (if (.RepoTags//[])==[] then (.RepoDigests//[])==[] else
        .RepoTags==[$a.ref] and all((.RepoDigests//[])[]; test("^(docker[.]io/library/)?"+$repo+"@sha256:[a-f0-9]{64}$")) end)) |
    $a.commit' <<<"$data") || return 1
  [[ "$sha" != "$current_commit" && "$sha" != "$rollback_commit" && "$sha" != "${target:-${head:-}}" ]]
}

cleanup_orphans() {
  local inventory id
  inventory=$(docker image ls --all --quiet --no-trunc | sort -u) || return 1
  [[ -n "$inventory" ]] || return 0
  cleanup_note "Daemon image IDs=$(wc -l <<<"$inventory") after pair scan"
  while read -r id; do
    [[ "$id" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
    if [[ -n ${accepted_ids[$id]:-} ]]; then
      events_recorded+=("image $id ACCEPTED")
      cleanup_note "Retained accepted ID $id (protected, shared or incomplete group)"
    elif [[ -n ${referenced_images[$id]:-} ]]; then
      events_recorded+=("image $id CONTAINER")
      cleanup_note "Container protects $id"
    elif cleanup_single "$id"; then
      cleanup_note "Eligible expired unaccepted or reviewed ID $id"
      (( preview )) && continue
      cleanup_container_images && [[ -z ${referenced_images[$id]:-} ]] && cleanup_single "$id" || return 1
      cleanup_remove "$id" || return 1
      removed_single=$((removed_single+1))
    else
      events_recorded+=("image $id REVIEW")
      cleanup_note "Review $id retained (missing proof, protected revision, age or ownership/reference mismatch)"
    fi
  done <<<"$inventory"
}

cleanup_paths() {
  local volume mount
  volume=$(compose "$state/compose.env" --profile ops config --format json | jq -er '
    (.services.backup.volumes[] | select(.type=="volume" and .target=="/var/lib/lumina-crm/backups").source) as $backup
    | .volumes[$backup] | select(.external==true).name | select(test("^[a-zA-Z0-9_.-]+$"))') || return 1
  mount=$(docker volume inspect --format '{{.Mountpoint}}' "$volume") || return 1
  [[ "$mount" == "/var/lib/lumina-crm/docker/volumes/$volume/_data" ]] || return 1
  paths=(/var/lib/lumina-crm/docker "$source_dir" "$state" "$log_root" "$mount")
  cleanup_note "Protected backup volume=$volume (inspect sets with backup-status)"
}

cleanup_space() {
  local path dev free nodes need=$((budget * 1073741824))
  local -A measured=()
  admitted=yes
  for path in "${paths[@]}"; do
    [[ "$(realpath -e -- "$path")" == "$path" ]] || return 1
    dev=$(stat -c %d -- "$path") || return 1
    if [[ -n ${measured[$dev]:-} ]]; then
      cleanup_note "$1 $path shares device=$dev"
      continue
    fi
    measured[$dev]=1
    read -r free nodes < <(df -B1 --output=avail,iavail -- "$path" | awk 'NR==2 {print $1,$2}') || return 1
    [[ "$free" =~ ^[0-9]{1,18}$ && "$nodes" =~ ^[0-9]{1,18}$ ]] || return 1
    events_recorded+=("fs $1 $dev $free $nodes $need")
    cleanup_note "$1 $path device=$dev bytes=$free required=$need inodes=$nodes minimum=10000"
    if (( free < need || nodes < 10000 )); then admitted=no; fi
    need=1073741824
  done
}

cleanup_cache_usage() {
  local raw summary
  raw=$(docker buildx du --builder lumina-crm-buildkit --format=json) || {
    command_rc=$?; reason=BUILDX_DU; return 1;
  }
  summary=$(jq -sr '
    def bytes:
      if type=="number" and .>=0 then .
      elif type=="string" then
        (capture("^(?<n>[0-9]+(?:[.][0-9]+)?) *(?<u>[kKMGT]?B)$") // error("unknown cache units"))
        | (.n | tonumber) * ({"B":1,"kB":1000,"KB":1000,"MB":1e6,"GB":1e9,"TB":1e12}[.u])
      else error("invalid cache size") end;
    reduce (.[]|if type=="array" then .[] else . end) as $r ([0,0];
      if ($r.Reclaimable|type)!="boolean" then error("invalid cache record") else
        ($r.Size|bytes) as $b | .[0]+=$b | if $r.Reclaimable then .[1]+=$b else . end end)
    | map(ceil) | @tsv' <<<"$raw") || { command_rc=$?; reason=BUILDX_FORMAT; return 1; }
  read -r total reclaimable <<<"$summary" || return 1
  [[ $total =~ ^[0-9]{1,18}$ && $reclaimable =~ ^[0-9]{1,18}$ ]] || { reason=BUILDX_FORMAT; return 1; }
  events_recorded+=("du $1 $total $reclaimable $goal")
  cleanup_note "BuildKit $1 estimated record bytes=$total reclaimable=$reclaimable goal=${goal}GB"
}

cleanup_prune() {
  local step=$1 code=0
  shift
  stage=prune-$step
  cleanup_note "Pruning lumina-crm-buildkit $* timeout=600s"
  docker buildx prune --builder lumina-crm-buildkit --force --max-used-space "${goal}GB" --reserved-space 2GB "$@" || code=$?
  events_recorded+=("prune $step $code")
  if (( code )); then
    cleanup_note 'Prune failed or timed out. No retry. Verify builder activity before another release.'
    docker buildx inspect lumina-crm-buildkit || :
    cleanup_cache_usage failure || :
    command_rc=$code
    reason=PRUNE_FAILED
    if (( code==124 || code==137 )); then reason=PRUNE_TIMEOUT; fi
    return 1
  fi
  stage=cache-after-$step
  cleanup_cache_usage after
}

# An image pair is not a transaction. Account for both IDs even if only the
# first was removed. Never retry the second deletion on an uncertain result.
cleanup_remove() {
  local id code=0 read_code=0 remaining
  stage=image-removal reason=IMAGE_RM
  docker image rm --no-prune "$@" || code=$?
  remaining=$(docker image ls --all --quiet --no-trunc) || read_code=$?
  events_recorded+=("rm $code $read_code")
  if (( read_code )); then
    for id in "$@"; do events_recorded+=("image $id UNKNOWN"); done
    reason=IMAGE_READBACK
    command_rc=$read_code
    return 1
  fi
  local retained=0
  for id in "$@"; do
    if grep -Fxq "$id" <<<"$remaining"; then
      retained=1
      events_recorded+=("image $id RETAINED")
    else
      events_recorded+=("image $id REMOVED")
      removed_ids[$id]=1
    fi
  done
  if (( code )); then command_rc=$code; return 1; fi
  if (( retained )); then reason=IMAGE_STILL_PRESENT; return 1; fi
  stage=images reason=INVENTORY
}

cleanup_policy() {
  local preview=0 keep=3 goal=8 hours=48
  stage=settings reason=SETTINGS mode=NORMAL
  local total reclaimable value result=COMPLETED
  local -A removed_ids=()
  local id inventory
  [[ ${action:-} != cleanup-status ]] || preview=1
  if [[ -n ${deploy_settings:-} ]]; then
    value=$(setting LUMINA_BUILD_FREE_GIB) || return 1
    budget=${value:-20}
    value=$(setting LUMINA_ARTIFACT_HOURS) || return 1
    hours=${value:-48}
  fi
  [[ "$budget" =~ ^[1-9][0-9]{0,2}$ && "$hours" =~ ^[1-9][0-9]{0,2}$ ]] &&
    (( budget >= 10 && budget <= 256 && hours >= 24 && hours <= 720 )) || return 1
  stage=space-before reason=PATHS_OR_SPACE
  cleanup_paths && cleanup_space before || return 1
  if [[ $admitted == no ]]; then mode=PRESSURE; keep=2; goal=3; fi
  cleanup_note "mode=$mode phase=$phase preview=$preview accepted=$current_commit rollback=$rollback_commit candidate=${target:-${head:-none}}"
  stage=cache-before reason=CACHE_USAGE
  cleanup_cache_usage before || return 1
  if (( preview )); then docker system df || return 1; fi
  stage=images reason=INVENTORY
  cleanup_images || return 1
  stage=logs reason=LOG_RETENTION
  cleanup_logs || return 1
  stage=image-verification reason=IMAGE_READBACK
  if (( ${#removed_ids[@]} )); then
    inventory=$(docker image ls --all --quiet --no-trunc) || { command_rc=$?; return 1; }
    for id in "${!removed_ids[@]}"; do
      if grep -Fxq "$id" <<<"$inventory"; then
        cleanup_note "Removal not verified for $id"
        return 1
      fi
    done
  fi
  if (( !preview )); then
    cleanup_prune recent --filter until=24h --filter 'type!=exec.cachemount' || return 1
    if (( total > goal*1000000000 && reclaimable )); then
      cleanup_prune regular --filter 'type!=exec.cachemount' || return 1
    fi
    if [[ $mode == PRESSURE ]] && (( total > goal*1000000000 && reclaimable )); then
      cleanup_prune pressure --all || return 1
    fi
    if (( total > goal*1000000000 && reclaimable )); then
      result=PARTIAL
      cleanup_note 'Still over target. Check shared layers, cache mounts, internal records and active leases.'
    fi
  fi
  stage=space-after reason=MEASUREMENT
  cleanup_space after || return 1
  cleanup_note "Removed $removed_pairs historical release pair(s) and $removed_logs ordinary log(s), singles=$removed_single"
  if (( preview )); then cleanup_note "PREVIEW build-admission=$admitted"; return 0; fi
  if [[ $admitted == no ]]; then
    outcome=CRITICAL reason=INSUFFICIENT_CAPACITY
    cleanup_note 'CRITICAL BLOCKED build-admission=no'
    return 3
  fi
  outcome=$result stage=complete reason=NONE
  if [[ $result == PARTIAL ]]; then reason=CACHE_OVER_TARGET; fi
  cleanup_note "$result build-admission=yes"
  [[ $result != PARTIAL || $phase == prebuild ]] || return 2
}

cleanup_run() {
  local LC_ALL=C
  set -o pipefail
  shopt -s nullglob
  if [[ -e "$pending" || -L "$pending" ]]; then
    cleanup_note 'BLOCKED A release is pending. Cleanup refused.'
    return 1
  fi
  local -a recovery=("$state"/*.candidate.env "$state"/*.recovery.env "$state"/*.rollback.env)
  if (( ${#recovery[@]} )); then
    reason=RECOVERY
    cleanup_note 'BLOCKED recovery environments are present. Cleanup skipped.'
    return 1
  fi
  local receipt rollback_commit rollback_deployment latest_deployment=
  stage=history outcome=FAILED reason=ACCEPTED_RECEIPT
  if ! receipt=$(jq -ce 'select((.commit | test("^[0-9a-f]{40}$")) and
    ((.rollbackCommit // "") | test("^([0-9a-f]{40})?$")))' "$state/last-success.json" 2>/dev/null); then
    cleanup_note 'FAILED accepted release could not be verified. Cleanup skipped.'
    return 1
  fi
  current_commit=$(jq -r '.commit' <<<"$receipt")
  rollback_commit=$(jq -r '.rollbackCommit // ""' <<<"$receipt")
  current_deployment=$(jq -r '.deploymentId // ""' <<<"$receipt")
  rollback_deployment=$(jq -r '.rollbackDeploymentId // ""' <<<"$receipt")
  if [[ -e "$state/latest.json" || -L "$state/latest.json" ]]; then
    if ! latest_deployment=$(jq -er 'select(.finalizationComplete == true and .requestArchived == true) |
      .deploymentId' "$state/latest.json" 2>/dev/null); then
      outcome=BLOCKED reason=NOT_FINALIZED
      cleanup_note 'BLOCKED latest deployment is not finalized. Cleanup skipped.'
      return 1
    fi
  fi

  local deployment_id_pattern='^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$'
  local i id result
  local -a records=("$state"/*.json) completed_ids=()
  local -A completed=()
  cleanup_note 'Checking accepted release history and available space'
  for ((i=${#records[@]}-1; i>=0; i--)); do
    id=${records[i]##*/}; id=${id%.json}
    [[ "$id" =~ $deployment_id_pattern ]] || continue
    if result=$(cleanup_success "${records[i]}" "$id"); then
      completed[$id]=$result
      completed_ids+=("$id")
    fi
  done
  local rc=0
  cleanup_policy "$@" || rc=$?
  if (( rc == 1 )); then
    cleanup_note "FAILED inventory, removal or verification. Build not admitted. Pairs=$removed_pairs logs=$removed_logs"
  fi
  return "$rc"
}

# Last attempted cleanup is independent of last-success/latest. Only normalized
# identities, classifications and counters cross the receipt boundary.
cleanup_receipt() {
  local tmp json
  json=$(printf '%s\n' "${events_recorded[@]}" | jq -Rnce \
    --arg phase "$phase" --arg started "$started" --arg commit "$current_commit" \
    --arg deployment "$current_deployment" --arg target "${target:-${head:-}}" \
    --arg status "$outcome" --arg stage "$stage" --arg reason "$reason" \
    --arg mode "$mode" --arg admission "$admitted" --argjson rc "$rc" --argjson command "$command_rc" \
    --argjson pairs "$removed_pairs" --argjson singles "$removed_single" --argjson logs "$removed_logs" '
    [inputs | select(length>0) | split(" ")] as $events |
    {schema:1, startedAt:$started, finishedAt:(now|todateiso8601),phase:$phase,commit:$commit,
     target:$target,deploymentId:$deployment,status:$status,stage:$stage,reason:$reason,
     exitCode:$rc,commandExitCode:$command,mode:$mode,
     buildAdmitted:($admission=="yes" and ($status=="COMPLETED" or $status=="PARTIAL")),
     devices:[$events[]|select(.[0]=="fs")|{sample:.[1],device:.[2],freeBytes:(.[3]|tonumber),
       freeInodes:(.[4]|tonumber),requiredBytes:(.[5]|tonumber)}],
     cache:[$events[]|select(.[0]=="du")|{sample:.[1],estimatedBytes:(.[2]|tonumber),
       reclaimableEstimate:(.[3]|tonumber),goalGB:(.[4]|tonumber)}],
     prune:[$events[]|select(.[0]=="prune")|{step:.[1],exitCode:(.[2]|tonumber)}],
     removedPairs:$pairs,removedSingles:$singles,removedLogs:$logs,
     removals:[$events[]|select(.[0]=="rm")|{exitCode:(.[1]|tonumber),readbackCode:(.[2]|tonumber)}],
     images:(reduce ($events[]|select(.[0]=="image")) as $e ({}; .[$e[1]] //= {id:$e[1],result:$e[2]})|[.[]]),
     nextAction:(if $reason=="PRUNE_TIMEOUT" then "VERIFY_BUILDER_IDLE"
       elif $status=="CRITICAL" then "RESTORE_CAPACITY"
       elif $status=="PARTIAL" then "CHECK_SHARED_CACHE_AND_LEASES"
       elif $status=="BLOCKED" then "RESOLVE_DEPLOYMENT"
       elif $status=="FAILED" then "INSPECT_STAGE_AND_INVENTORY" else "NONE" end)}') || return 1
  # cleanup can be called from an if/|| context, where errexit is ineffective.
  tmp=$(mktemp "$state/.cleanup.XXXXXX") || return 1
  printf '%s\n' "$json" >"$tmp" && chmod 0640 "$tmp" && sync "$tmp" &&
    mv -fT -- "$tmp" "$state/last-cleanup.json" && sync "$state"
}

cleanup_release() {
  local phase=${1:-manual} rc=0 started stage=protection reason=PENDING outcome=BLOCKED command_rc=null
  local current_commit='' current_deployment='' mode=UNKNOWN admitted=no removed_pairs=0 removed_single=0 removed_logs=0
  local -a events_recorded=() paths=()
  local budget=20
  started=$(date -u +%FT%TZ) || return 1
  cleanup_run "$@" || rc=$?
  [[ ${action:-} != cleanup-status ]] || return "$rc"
  if (( rc == 1 )) && [[ $outcome == FAILED && ${#paths[@]} -gt 0 && $stage != space-* ]]; then
    cleanup_space after || admitted=no
  fi
  cleanup_note "$outcome phase=$phase stage=$stage reason=$reason exit=$rc command=$command_rc"
  cleanup_receipt || { cleanup_note 'FAILED cleanup receipt unavailable. Inspect the deployment log.'; return 1; }
  return "$rc"
}
