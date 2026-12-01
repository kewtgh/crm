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
        .RepoTags == [$ref] and (.RepoDigests // []) == [];
      select(length == 2 and (.[0] | valid($app; $aid; "application")) and
        (.[1] | valid($ops; $oid; "operations"))) |
      if (.[0] | exclusive($app)) and (.[1] | exclusive($ops)) then "exclusive" else "shared" end'
}

cleanup_images() {
  local rank=0 id commit app app_id ops_id pair refs ref
  local -A referenced_images=() seen=() available=()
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
    [[ -z "${seen[$commit]:-}" && -n "${available[lumina-crm:$commit]:-}" &&
       -n "${available[lumina-crm-ops:$commit]:-}" ]] || continue
    # Count only complete pairs whose identities still match their accepted deployment.
    pair=$(cleanup_image_pair "$commit" "$app" "$app_id" "$ops_id") || continue
    seen[$commit]=1
    rank=$((rank + 1))
    if (( rank <= 3 )) || [[ "$commit" == "$current_commit" || "$commit" == "$rollback_commit" ||
      "$pair" != exclusive || -n "${referenced_images[$app_id]:-}${referenced_images[$ops_id]:-}" ]]; then
      continue
    fi
    cleanup_note "Removing accepted application and operations images for $commit"
    # IDs bind deletion to inspected content. Docker also checks container references at removal.
    if ! docker image rm --no-prune "$app_id" "$ops_id" >/dev/null 2>&1; then
      cleanup_note "WARNING: image pair removal did not complete for $commit"
      return 1
    fi
    removed_pairs=$((removed_pairs + 1))
  done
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
      rm -- "$file" || return 1
      removed_logs=$((removed_logs + 1))
    fi
  done
}

cleanup_cache_usage() {
  local summary
  if ! summary=$(docker buildx du --builder lumina-crm-buildkit 2>/dev/null |
    awk '/^Total:[[:space:]]+[0-9.]+[[:space:]]*[A-Za-z]+[[:space:]]*$/ {print substr($0,index($0,$2))}') ||
    [[ -z "$summary" ]]; then
    cleanup_note "WARNING: BuildKit cache usage $1 is unavailable."
    return 1
  fi
  cleanup_note "BuildKit cache $1 $summary"
}

cleanup_space() {
  local directory=$1 available
  if ! available=$(df -B1 --output=avail -- "$directory" 2>/dev/null | awk 'NR==2 {print $1}') ||
    [[ ! "$available" =~ ^[0-9]+$ ]]; then
    cleanup_note "WARNING: free space $2 on filesystem for $directory is unavailable."
    return 1
  fi
  cleanup_note "Free space $2 on filesystem for $directory: $available bytes"
  if [[ "$2" == after ]] && (( available < 10000000000 )); then
    cleanup_note "WARNING: free space below 10 GB on filesystem for $directory"
    return 1
  fi
}

cleanup_release() {
  local LC_ALL=C
  shopt -s nullglob
  if [[ -e "$pending" || -L "$pending" ]]; then
    cleanup_note 'A release is pending. Cleanup refused.'
    return 1
  fi
  local -a recovery=("$state"/*.candidate.env "$state"/*.recovery.env "$state"/*.rollback.env)
  if (( ${#recovery[@]} )); then
    cleanup_note 'WARNING: recovery environments are present. Cleanup skipped.'
    return 1
  fi
  local receipt current_commit rollback_commit current_deployment rollback_deployment latest_deployment=
  if ! receipt=$(jq -ce 'select((.commit | test("^[0-9a-f]{40}$")) and
    ((.rollbackCommit // "") | test("^([0-9a-f]{40})?$")))' "$state/last-success.json" 2>/dev/null); then
    cleanup_note 'WARNING: accepted release could not be verified. Cleanup skipped.'
    return 1
  fi
  current_commit=$(jq -r '.commit' <<<"$receipt")
  rollback_commit=$(jq -r '.rollbackCommit // ""' <<<"$receipt")
  current_deployment=$(jq -r '.deploymentId // ""' <<<"$receipt")
  rollback_deployment=$(jq -r '.rollbackDeploymentId // ""' <<<"$receipt")
  if [[ -e "$state/latest.json" || -L "$state/latest.json" ]]; then
    if ! latest_deployment=$(jq -er 'select(.finalizationComplete == true and .requestArchived == true) |
      .deploymentId' "$state/latest.json" 2>/dev/null); then
      cleanup_note 'WARNING: latest deployment is not finalized. Cleanup skipped.'
      return 1
    fi
  fi

  local deployment_id_pattern='^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$'
  local i id result warning=0 removed_pairs=0 removed_logs=0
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
  cleanup_space /var/lib/lumina-crm/docker before || warning=1
  cleanup_space "$log_root" before || warning=1
  cleanup_note 'Checking historical image pairs and deployment logs'
  cleanup_images || warning=1
  if ! cleanup_logs; then
    warning=1
    cleanup_note 'WARNING: deployment log cleanup did not complete.'
  fi
  cleanup_cache_usage before || warning=1
  cleanup_note 'Pruning eligible cache on lumina-crm-buildkit'
  if ! docker buildx prune --builder lumina-crm-buildkit --force --filter until=24h \
    --max-used-space 12GB --reserved-space 2GB --min-free-space 10GB >/dev/null 2>&1; then
    warning=1
    cleanup_note 'WARNING: dedicated BuildKit cache cleanup did not complete.'
  fi
  cleanup_cache_usage after || warning=1
  cleanup_space /var/lib/lumina-crm/docker after || warning=1
  cleanup_space "$log_root" after || warning=1
  cleanup_note "Removed $removed_pairs historical release pair(s) and $removed_logs ordinary log(s)"
  if (( warning )); then
    cleanup_note 'Finished with warnings.'
    return 1
  fi
  cleanup_note 'Completed.'
}
