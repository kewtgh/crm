#!/usr/bin/env bash
set -Eeuo pipefail
umask 027

export PATH=/usr/local/bin:/usr/bin:/bin
source_dir=/opt/lumina-crm/source
state=/var/lib/lumina-crm/deployments
log_root=/var/log/lumina-crm/deployments
storage=/var/lib/lumina-crm/storage-maintenance
deploy_settings=/etc/lumina-crm/deploy.env
builder=lumina-crm-buildkit
pending="$state/request.json"
legacy_base=03a6e5839a670c8e450d6887c949e36984876eec

die() { printf 'CRM release: %s\n' "$*" >&2; exit 1; }

action=${1:-update}
pin=${2:-}
case "$action" in
  update) [[ $# -le 2 ]] || die 'Usage: production.sh update [reviewed-sha]' ;;
  adopt) [[ $# == 2 && -n "$pin" ]] || die 'Usage: production.sh adopt reviewed-sha' ;;
  postgres-upgrade) [[ $# -le 2 ]] || die 'Usage: production.sh postgres-upgrade [sha256:digest]' ;;
  backup-verify) [[ $# == 2 ]] || die 'Usage: production.sh backup-verify BACKUP_FILE' ;;
  postgres-collation-check|postgres-collation-repair) [[ $# == 1 ]] || die "Usage: production.sh $action" ;;
  resume|rollback|status|cleanup|cleanup-status|backup-status) [[ $# == 1 ]] || die "Usage: production.sh $action" ;;
  *) die 'Usage: production.sh update|adopt|status|resume|rollback|postgres-upgrade|postgres-collation-check|postgres-collation-repair|backup-status|backup-verify|cleanup|cleanup-status' ;;
esac
if [[ "$action" == postgres-upgrade ]]; then
  [[ -z "$pin" || "$pin" =~ ^sha256:[0-9a-f]{64}$ ]] || die 'Expected an official PostgreSQL image digest.'
elif [[ "$action" == backup-verify ]]; then
  [[ "$pin" =~ ^lumina-crm-[0-9]{8}T[0-9]{6}Z\.dump\.enc$ ]] || die 'Supply the exact managed BACKUP_FILE basename.'
else
  [[ -z "$pin" || "$pin" =~ ^[0-9a-f]{40}$ ]] || die 'A full Git SHA is required.'
fi
[[ $(id -un) == lumina-crm && $EUID != 0 ]] || die 'Run as the dedicated lumina-crm user.'
command -v jq >/dev/null || die 'Install jq on the CRM host before running this command.'

if [[ "$action" == status ]]; then
  cleanup_info='{}'
  if [[ -f "$state/last-cleanup.json" && ! -L "$state/last-cleanup.json" ]]; then
    cleanup_info=$(jq -cse 'select(length==1) | .[0] | select(.schema==1 and (.status|type)=="string") |
      {lastCleanup:{deploymentId,commit,target,phase,finishedAt,status,stage,reason,exitCode,commandExitCode,
        removedPairs,removedSingles,removedLogs,buildAdmitted,devices,cache,nextAction}}' "$state/last-cleanup.json") || {
      printf 'WARNING: last cleanup receipt unreadable. Inspect the deployment log.\n' >&2
      cleanup_info='{"lastCleanup":null}'
    }
  fi
  if [[ -e "$pending" ]]; then
    jq --argjson cleanup "$cleanup_info" '{requestId, mode, stage, targetCommit} + $cleanup +
      (if (.mode // "" | startswith("postgres-")) then
        {failure,beforeBackup,afterBackup,logPath} | with_entries(select(.value != null)) else {} end)' "$pending"
  else
    jq --argjson cleanup "$cleanup_info" '{deploymentId, commit, version, acceptedAt, releaseHealth} + $cleanup' "$state/last-success.json"
  fi
  exit
fi

# Use the same inodes and order as V1 admission, execution and maintenance.
for lock in /var/lib/lumina-crm/{request-admission,deploy,maintenance}.lock; do
  [[ -f "$lock" && ! -L "$lock" && -O "$lock" ]] || die "Missing CRM-owned lock: $lock"
done
exec 7<>/var/lib/lumina-crm/request-admission.lock
exec 8<>/var/lib/lumina-crm/deploy.lock
exec 9<>/var/lib/lumina-crm/maintenance.lock
for descriptor in 7 8 9; do
  flock -n -E 73 "$descriptor" || { printf 'BLOCKED Another CRM deployment or maintenance task holds a lock.\n' >&2; exit 73; }
done
if [[ "$action" == cleanup* && ( -e "$pending" || -L "$pending" ) ]]; then
  printf 'BLOCKED A release is pending. Cleanup refused; use status and resolve the request first.\n' >&2
  exit 73
fi

[[ "$(systemctl show --property=ActiveState --value lumina-crm-deploy.service)" == inactive ]] ||
  die 'The old deploy service must be inactive. Inspect its journal before proceeding.'
for unit in lumina-crm-backup.service lumina-crm-restore-test.service; do
  unit_state=$(systemctl show --property=LoadState --value "$unit")
  case "$unit_state" in
    not-found|masked) continue ;;
  esac
  unit_command=$(systemctl show --property=ExecStart --value "$unit")
  [[ "$unit_command" == *'/var/lib/lumina-crm/deploy.lock'* &&
     "$(systemctl show --property=NeedDaemonReload --value "$unit")" == no ]] ||
    die "Install and reload the updated $unit before releasing."
  [[ "$(systemctl show --property=ActiveState --value "$unit")" == inactive ]] ||
    { printf 'BLOCKED Wait for %s to finish.\n' "$unit" >&2; exit 73; }
done
[[ "$(systemctl show --property=NeedDaemonReload --value lumina-crm.service)" == no ]] ||
  die 'Reload the updated application service before releasing.'
for property in ExecStart ExecReload; do
  unit_command=$(systemctl show --property="$property" --value lumina-crm.service)
  [[ "$unit_command" == *'/var/lib/lumina-crm/deploy.lock'* && "$unit_command" == *"$pending"* ]] ||
    die 'The application service is missing its pending-release guard.'
done
if [[ -e "$storage/host-upgrade-active.json" ]]; then
  jq -e '.stage == "COMPLETE"' "$storage/host-upgrade-active.json" >/dev/null ||
    die 'An earlier host maintenance operation is unresolved.'
fi

[[ -d "$source_dir" && "$(realpath -e "$source_dir")" == "$source_dir" ]] ||
  die 'The CRM source directory is missing or redirected.'
cd "$source_dir"
account_home=$(getent passwd "$EUID" | cut -d: -f6)
[[ "$account_home" == /* ]] || die 'The CRM account home is unavailable.'
runtime_dir="/run/user/$EUID"
socket="$runtime_dir/docker.sock"
endpoint="unix://$socket"
docker_config=/var/lib/lumina-crm/docker-config
[[ -S "$socket" && ! -L "$socket" && -O "$socket" && "$(realpath -e "$socket")" == "$socket" ]] ||
  die 'The dedicated CRM Rootless Docker socket is unavailable.'
for directory in "$docker_config" "$docker_config/buildx"; do
  [[ -d "$directory" && -O "$directory" && "$(realpath -e "$directory")" == "$directory" ]] ||
    die 'The dedicated CRM Docker configuration is unavailable.'
done
clean_env=(env -i "PATH=$PATH" "HOME=$account_home" LANG=C.UTF-8)
docker_env=("DOCKER_HOST=$endpoint" "DOCKER_CONFIG=$docker_config" "BUILDX_CONFIG=$docker_config/buildx"
  "XDG_RUNTIME_DIR=$runtime_dir" "DBUS_SESSION_BUS_ADDRESS=unix:path=$runtime_dir/bus")
docker() {
  "${clean_env[@]}" "${docker_env[@]}" timeout --kill-after=10s 60s docker "$@" </dev/null 7>&- 8>&- 9>&-
}
git() { "${clean_env[@]}" git "$@"; }

# Read only the settings used by this entrypoint. Values are data, including proxy URLs.
[[ -f "$deploy_settings" && -r "$deploy_settings" &&
   "$(realpath -e "$deploy_settings")" == "$deploy_settings" &&
   "$(stat -c %u "$deploy_settings")" == 0 ]] || die 'Expected a readable root-owned deploy.env.'
settings_mode=$(stat -c %a "$deploy_settings")
(( (8#$settings_mode & 022) == 0 )) || die 'deploy.env is writable by the deploy account or other users.'
setting() {
  awk -v key="$1" '
    $0 ~ "^[[:space:]]*" key "[[:space:]]*=" {
      sub(/^[^=]*=[[:space:]]*/, ""); sub(/[[:space:]]+$/, ""); value=$0; count++
      quote=substr(value,1,1)
      if (quote == "\"" || quote == sprintf("%c",39)) {
        if (length(value)<2 || substr(value,length(value),1)!=quote) exit 1
        value=substr(value,2,length(value)-2)
      }
    }
    END { if (count>1) exit 1; print value }' "$deploy_settings"
}
[[ "$(setting DOCKER_HOST)" == "$endpoint" ]] || die 'deploy.env names a different Docker daemon.'
git_proxy=$(setting LUMINA_GIT_PROXY) || die 'Invalid Git proxy setting.'
build_proxy=$(setting LUMINA_DOCKER_PROXY) || die 'Invalid Docker proxy setting.'
for proxy in "$git_proxy" "$build_proxy"; do
  [[ -z "$proxy" || "$proxy" =~ ^(https?|socks5h?)://[^[:space:]]+$ ]] || die 'Invalid release proxy URL.'
done

info=$(docker info --format '{{.DockerRootDir}}|{{.CgroupDriver}}|{{.CgroupVersion}}|{{json .SecurityOptions}}')
[[ "$info" == '/var/lib/lumina-crm/docker|systemd|2|'*'"name=rootless"'* ]] ||
  die 'Expected the CRM Rootless Docker data directory and systemd cgroup v2.'
marker="$storage/builder-owner.json"
[[ -f "$marker" && ! -L "$marker" && -O "$marker" ]] || die 'CRM BuildKit ownership marker is missing.'
config_digest=$(sha256sum /etc/lumina-crm/buildkitd.toml); config_digest=${config_digest%% *}
proxy_digest=null
if [[ -n "$build_proxy" ]]; then
  proxy_digest=$(printf '%s' "$build_proxy" | sha256sum); proxy_digest="\"${proxy_digest%% *}\""
fi
jq -e --arg digest "$config_digest" --argjson proxy "$proxy_digest" '
  .owner == "kewtgh/crm" and .builder == "lumina-crm-buildkit" and .driver == "docker-container" and
  .builderNetworkMode == "host" and .configSha256 == $digest and
  (.dockerProxyEnabled // false) == ($proxy != null) and .dockerProxySha256 == $proxy' "$marker" >/dev/null ||
  die 'CRM BuildKit ownership or configuration could not be verified.'
inspect=$(docker buildx inspect "$builder" 2>/dev/null) || die 'Could not inspect the dedicated CRM builder.'
[[ "$(sed -n 's/^Name:[[:space:]]*//p' <<<"$inspect" | head -n 1)" == "$builder" &&
   "$(sed -n 's/^Driver:[[:space:]]*//p' <<<"$inspect")" == docker-container &&
   "$(sed -n 's/^Endpoint:[[:space:]]*//p' <<<"$inspect")" == "$endpoint" ]] &&
  grep -Eq '^Driver Options:.*[[:space:]]network="host"([[:space:]]|$)' <<<"$inspect" ||
  die 'The builder does not point exclusively at the CRM Rootless daemon.'
unset inspect

worktree_status=$(git status --porcelain)
[[ "$(git rev-parse --show-toplevel)" == "$source_dir" &&
   "$(git branch --show-current)" == main && -z "$worktree_status" ]] ||
  die 'Expected a clean main worktree.'
case "$(git remote get-url origin)" in
  git@github.com:kewtgh/crm.git|https://github.com/kewtgh/crm.git) ;;
  *) die 'Expected the CRM origin repository.' ;;
esac
head=$(git rev-parse HEAD)
if [[ "$action" == update || "$action" == adopt ]]; then
  [[ ! -e "$pending" && ! -L "$pending" ]] ||
    die 'A release is pending. Use status and follow the resume instructions.'
  [[ -s "$state/compose.env" ]] || die 'An existing accepted Compose environment is required.'
  accepted_commit=$(jq -er '.commit | select(test("^[0-9a-f]{40}$"))' "$state/last-success.json")
  if [[ "$action" == adopt ]]; then
    [[ "$head" == "$legacy_base" && "$accepted_commit" == "$legacy_base" &&
       "$(systemctl show --property=Result --value lumina-crm-deploy.service)" == success ]] ||
      die 'First adoption requires the accepted v3.47.0 checkout.'
  fi
  git merge-base --is-ancestor "$accepted_commit" "$head" ||
    die 'The worktree is behind or diverges from the accepted release.'
  read -r free inodes < <(df -B1 --output=avail,iavail -- "$source_dir" | awk 'NR==2 {print $1,$2}') &&
    [[ "$free" =~ ^[0-9]+$ && "$inodes" =~ ^[0-9]+$ ]] && (( free >= 67108864 && inodes >= 1024 )) ||
    die 'BLOCKED: insufficient checkout space. Run the installed production.sh cleanup and inspect free space before fetch.'
  fetch_env=()
  if [[ -n "$git_proxy" ]]; then
    fetch_env=("GIT_CONFIG_COUNT=1" "GIT_CONFIG_KEY_0=http.proxy" "GIT_CONFIG_VALUE_0=$git_proxy")
  fi
  "${clean_env[@]}" "${fetch_env[@]}" GIT_TERMINAL_PROMPT=0 \
    timeout --kill-after=10s 120s git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main </dev/null 7>&- 8>&- 9>&-
  target=$(git rev-parse --verify refs/remotes/origin/main^{commit})
  printf 'CRM release: Git %s -> %s\n' "$head" "$target"
  [[ -z "$pin" || "$target" == "$pin" ]] || die 'origin/main differs from the reviewed SHA.'
  git merge-base --is-ancestor "$head" "$target" || die 'origin/main does not fast-forward the checkout.'
  git cat-file -e "$target:deploy/libexec/production-release.sh" ||
    die 'The target commit does not have the Bash release implementation.'
  git merge --ff-only --no-edit "$target"
  worktree_status=$(git status --porcelain)
  [[ "$(git rev-parse HEAD)" == "$target" && -z "$worktree_status" ]] ||
    die 'The target worktree changed during fast-forward.'
elif [[ "$action" == resume || "$action" == rollback ]]; then
  target=$head
  jq -e --arg target "$target" '.entrypoint == "bash" and .targetCommit == $target' "$pending" >/dev/null ||
    die 'The pending request does not match this checkout and Bash entrypoint.'
fi

# Execute release logic from the fixed checkout with the original lock descriptors still open.
# shellcheck source=deploy/libexec/production-release.sh
source "$source_dir/deploy/libexec/production-release.sh"
if [[ "$action" == cleanup* ]]; then
  run_release_cleanup
elif [[ "$action" == postgres-upgrade || "$action" == postgres-collation-check || "$action" == postgres-collation-repair ||
        "$action" == backup-status || "$action" == backup-verify ]] ||
   { [[ "$action" == resume ]] && jq -e '.mode | IN("postgres-upgrade","postgres-collation-repair")' "$pending" >/dev/null; }; then
  source "$source_dir/deploy/libexec/postgres-maintenance.sh"
  source "$source_dir/deploy/libexec/postgres-collation.sh"
  postgres_maintenance
else
  release
fi
