#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
source deploy/libexec/production-cleanup.sh

fixture=$(mktemp -d)
trap 'rm -r -- "$fixture"' EXIT
state="$fixture/state" log_root="$fixture/logs" pending="$fixture/state/request.json"
mkdir -p "$state" "$log_root"
events="$fixture/events"
touch "$events"

commit() { printf '%040x' "$1"; }
image() { printf 'sha256:%064x' "$1"; }
deployment() { printf '20261001T0000%02dZ-00000000' "$1"; }

for n in {1..9}; do
  id=$(deployment "$n")
  jq -cn --arg id "$id" --arg commit "$(commit "$n")" --arg app "$(image "$n")" --arg ops "$(image "$((10+n))")" '{
    entrypoint:"bash", mode:"deploy", deploymentId:$id, requestId:"11111111-1111-1111-1111-111111111111",
    targetCommit:$commit, targetImage:("lumina-crm:"+$commit), targetImageId:$app, targetOpsId:$ops,
    result:"SUCCESS", applicationAccepted:true, finalizationComplete:true, requestArchived:true}' >"$state/$id.json"
  cp "$state/$id.json" "$state/request-$id.json"
done
for n in {1..24}; do
  touch -d '31 days ago' "$log_root/$(deployment "$n").log"
done
touch "$log_root/$(deployment 1).log"
touch "$log_root/$(deployment 2).log" # Retain even a log associated with a retired image when recent.
rm -- "$state/request-$(deployment 4).json"
jq -cn --arg current "$(commit 9)" --arg rollback "$(commit 5)" \
  --arg id "$(deployment 9)" --arg rid "$(deployment 5)" \
  '{commit:$current,rollbackCommit:$rollback,deploymentId:$id,rollbackDeploymentId:$rid}' >"$state/last-success.json"
cp "$state/$(deployment 9).json" "$state/latest.json"

cleanup_paths() { paths=("$state"); }
( paths=("$state" "$log_root"); budget=20; cleanup_space probe ) >"$fixture/space"
grep -q 'shares device' "$fixture/space"
df() { printf 'Avail Inodes\n%s 100000\n' "${space:-30000000000}"; }
docker() {
  case "$*" in
    'container ls --all --quiet --no-trunc') printf '%064d\n' 1 ;;
    'container inspect --format {{.Image}}|{{.Name}} '*)
      [[ ! -e "$fixture/inspect-failure" ]] || return 1
      printf '%s|/fixture-stopped\n' "$(image 16)" ;;
    'image ls --all --quiet --no-trunc')
      if [[ ${fault_rm:-} == unreadable && -e "$fixture/removed" ]]; then return 19; fi
      if [[ ${fault_rm:-} == partial && -e "$fixture/removed" ]]; then image 12; fi
      return 0 ;;
    'image ls --filter label=com.lumina.crm.repository=kewtgh/crm --format {{.Repository}}:{{.Tag}}')
      local i
      for i in {1..9}; do
        printf 'lumina-crm:%s\nlumina-crm-ops:%s\n' "$(commit "$i")" "$(commit "$i")"
      done ;;
    'image inspect '*)
      local sha=${3#*:} n
      n=$((16#$sha))
      [[ "$4" == "lumina-crm-ops:$sha" ]] || return 1
      if [[ "$n" == 3 || ( "$n" == 2 && -e "$fixture/removed" ) ]]; then return 1; fi
      jq -cn --arg app "$3" --arg ops "$4" --arg sha "$sha" \
        --arg appId "$(image "$n")" --arg opsId "$(image "$((10+n))")" --arg n "$n" '
        def item($id; $ref; $kind):
          {Id:$id, RepoTags:[$ref], RepoDigests:[(($ref|split(":")[0])+"@sha256:"+("b"*64))], Config:{Labels:{
            "com.lumina.crm.managed":"true", "com.lumina.crm.repository":"kewtgh/crm",
            "org.opencontainers.image.revision":$sha, "com.lumina.crm.image-kind":$kind}}};
        [item($appId;$app;"application"), item($opsId;$ops;"operations")]
        | if $n=="1" then .[0].RepoDigests += ["other-project@sha256:"+("c"*64)] else . end' ;;
    'image rm --no-prune '*)
      [[ "$*" == "image rm --no-prune $(image 2) $(image 12)" ]] || return 98
      touch "$fixture/removed"
      if [[ -n ${fault_rm:-} ]]; then return 17; fi
      printf 'removed-pair\n' >>"$events" ;;
    'buildx du --builder lumina-crm-buildkit --format=json') printf '{"Size":"%sGB","Reclaimable":true}\n' "${used:-3}" ;;
    'system df') return 0 ;;
    'buildx inspect '*) return 0 ;;
    'buildx prune --builder lumina-crm-buildkit --force '*)
      [[ ${broken:-} != yes ]] || return 124
      printf 'pruned-cache\n' >>"$events" ;;
    *) printf 'Unexpected Docker call: %s\n' "$*" >&2; return 99 ;;
  esac
}

report=$state/last-cleanup.json
receipt=$(sha256sum "$state/last-success.json")
cleanup_release >"$fixture/first"
jq -e '.status=="COMPLETED" and .removedPairs==1 and (.devices|length)==2 and
  ([.images[]|select(.result=="REMOVED")]|length)==2 and any(.images[];.result=="CONTAINER")' "$report"
before=$(sha256sum "$report")
action=cleanup-status cleanup_release >"$fixture/preview"
[[ "$before" == "$(sha256sum "$report")" ]]
grep -Fq 'Removed 1 historical release pair(s) and 1 ordinary log(s)' "$fixture/first"
[[ -e "$fixture/removed" && -e "$state/request-$(deployment 3).json" && -e "$state/$(deployment 3).json" ]]
[[ ! -e "$log_root/$(deployment 3).log" && -e "$log_root/$(deployment 4).log" ]]
cleanup_release >"$fixture/repeat"
grep -Fq 'Removed 0 historical release pair(s) and 0 ordinary log(s)' "$fixture/repeat"
[[ "$receipt" == "$(sha256sum "$state/last-success.json")" ]]

if used=28 cleanup_release >"$fixture/over"; then exit 1; fi
jq -e '.status=="PARTIAL" and .exitCode==2 and .buildAdmitted and (.prune|length)==2' "$report"
grep -q PARTIAL "$fixture/over"
if target=$(commit 7) space=100 cleanup_release prebuild >"$fixture/low"; then exit 1; fi
jq -e '.status=="CRITICAL" and .exitCode==3 and (.buildAdmitted|not)' "$report"
grep -q CRITICAL "$fixture/low"
if broken=yes cleanup_release >"$fixture/failed"; then exit 1; fi
jq -e '.status=="FAILED" and .commandExitCode==124 and .reason=="PRUNE_TIMEOUT" and (.prune|length)==1' "$report"
if used='invalid' cleanup_release >"$fixture/format" 2>&1; then exit 1; fi
jq -e '.reason=="BUILDX_FORMAT" and (.prune|length)==0' "$report"
rm -- "$fixture/removed"
if fault_rm=unreadable cleanup_release >"$fixture/unreadable"; then exit 1; fi
jq -e '.reason=="IMAGE_READBACK" and .commandExitCode==19 and .removals[0].exitCode==17 and
  ([.images[]|select(.result=="UNKNOWN")]|length)==2' "$report"
rm -- "$fixture/removed"
if fault_rm=partial cleanup_release >"$fixture/rm"; then exit 1; fi
jq -e '.commandExitCode==17 and .reason=="IMAGE_RM" and .removedPairs==0 and
 any(.images[];.result=="REMOVED") and any(.images[];.result=="RETAINED")' "$report"
[[ "$receipt" == "$(sha256sum "$state/last-success.json")" ]]
grep -q FAILED "$fixture/failed"
event_snapshot=$(cat "$events")
touch "$pending"
if cleanup_release >"$fixture/pending"; then exit 1; fi
grep -Fq 'A release is pending' "$fixture/pending"
rm -- "$pending"
touch "$state/fixture.recovery.env"
if cleanup_release >"$fixture/recovery"; then exit 1; fi
[[ "$event_snapshot" == "$(cat "$events")" && -e "$state/fixture.recovery.env" ]]
rm -- "$state/fixture.recovery.env"
touch "$fixture/inspect-failure"
jq -e '.status=="BLOCKED" and .reason=="RECOVERY"' "$report"
if cleanup_release >"$fixture/inspect"; then exit 1; fi
grep -Fq 'Image cleanup skipped' "$fixture/inspect"
[[ $(grep -c '^removed-pair$' "$events") == 1 ]]

# Exercise the real entrypoint up to the host probes with temporary lock paths.
# Both the CI user and the disposable local Linux test user can own these locks.
[[ "$EUID" != 0 ]]
for lock in request-admission deploy maintenance; do touch "$fixture/$lock.lock"; done
sed -e "s@/var/lib/lumina-crm@$fixture@g" -e "s@\$(id -un) == lumina-crm@\$(id -un) == $(id -un)@" \
  deploy/production.sh >"$fixture/entrypoint"
mkdir -p "$fixture/deployments"
cp "$state/last-success.json" "$report" "$fixture/deployments/"
bash "$fixture/entrypoint" status | jq -se 'length==1 and .[0].lastCleanup.status=="FAILED" and .[0].commit!=null'
printf 'unreadable' >"$fixture/deployments/last-cleanup.json"
bash "$fixture/entrypoint" status 2>"$fixture/warning" | jq -e '.lastCleanup==null and .commit!=null'
grep -q 'receipt unreadable' "$fixture/warning"
touch "$fixture/deployments/request.json"
exec 10<>"$fixture/maintenance.lock"
flock -n 10
code=0
bash "$fixture/entrypoint" cleanup >"$fixture/locked" 2>&1 || code=$?
[[ "$code" == 73 ]]
flock -u 10
exec 10>&-
code=0
bash "$fixture/entrypoint" cleanup >"$fixture/manual-pending" 2>&1 || code=$?
[[ "$code" == 73 ]]
grep -Fq 'A release is pending. Cleanup refused' "$fixture/manual-pending"
printf 'PASS cleanup pair selection, log retention, idempotency, recovery protection and manual locks\n'
