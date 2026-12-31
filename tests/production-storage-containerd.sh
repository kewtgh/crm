#!/usr/bin/env bash
# Only run inside a disposable, disconnected DinD lab with no host socket.
set -Eeuo pipefail
[[ ${CRM_DISPOSABLE_DIND:-} == 3594 && -f /.dockerenv && -e /var/run/docker.pid ]]
unset DOCKER_HOST DOCKER_CONTEXT
export DOCKER_HOST=unix:///var/run/docker.sock
[[ "$(findmnt -n -o FSTYPE -T /var/lib/docker)" == tmpfs ]]
[[ "$(docker version -f '{{.Server.Version}}')" == 29.* &&
   "$(docker info -f '{{json .DriverStatus}}')" == *io.containerd.snapshotter.v1* &&
   -z "$(docker image ls -aq)" && -z "$(docker ps -aq)" ]]
library=$PWD/deploy/libexec/production-cleanup.sh
source "$library"
state=$(mktemp -d)
log_root=$state pending=$state/request.json
mkdir "$state/build"
cd "$state/build"
# Use this isolated engine's embedded BuildKit, never the workstation builder.
docker() {
  local args=("$@")
  if [[ $1 == buildx && ${3:-} == --builder && $4 == lumina-crm-buildkit ]]; then args[3]=default; fi
  command docker "${args[@]}"
}
cleanup_paths() { paths=(/var/lib/docker); }
cleanup_space() { df -B1 /var/lib/docker; admitted=yes; }
for n in {1..7}; do
  sha=$(printf '%040x' "$n")
  for kind in application operations; do
    repo=lumina-crm
    [[ $kind == application ]] || repo+=-ops
    ref=$repo:$sha
    head -c 1048576 /dev/urandom >payload
    cat >Dockerfile <<EOF
FROM scratch
LABEL com.lumina.crm.managed=true com.lumina.crm.repository=kewtgh/crm org.opencontainers.image.revision=$sha com.lumina.crm.image-kind=$kind
COPY payload /payload
CMD ["/payload"]
EOF
    docker buildx build --load --provenance=false -q -t "$ref" .
    docker image inspect "$ref" | jq -ce '.[0]|select(.RepoDigests|length==1)|{Id,RepoDigests}'
    id=$(docker image inspect -f '{{.Id}}' "$ref")
    if [[ $kind == application ]]; then app=$id; fi
    if (( n==7 )); then
      jq -cn --arg id "$id" --arg ref "$ref" --arg sha "$sha" \
        '{id:$id,ref:$ref,commit:$sha,kind:"application",purpose:"build",owner:"kewtgh/crm",request:"11111111-1111-1111-1111-111111111111",imported:1}' >"$state/artifact-${id#sha256:}.json"
      chmod 600 "$state/artifact-${id#sha256:}.json"
      break
    fi
  done
  if (( n==7 )); then break; fi
  if (( n==1 )); then docker tag "$app" external:shared; fi
  if (( n==2 )); then docker create "lumina-crm:$sha"; fi
  dep=20261201T00000${n}Z-00000000
  jq -cn --arg id "$dep" --arg sha "$sha" --arg app "$app" --arg ops "$id" '{
    entrypoint:"bash",mode:"deploy",deploymentId:$id,requestId:"11111111-1111-1111-1111-111111111111",
    targetCommit:$sha,targetImage:("lumina-crm:"+$sha),targetImageId:$app,targetOpsId:$ops,
    result:"SUCCESS",applicationAccepted:true,finalizationComplete:true,requestArchived:true}' >"$state/$dep.json"
  cp "$state/$dep.json" "$state/request-$dep.json"
done
jq -cn --arg c "$(printf %040x 6)" --arg r "$(printf %040x 5)" '{commit:$c,rollbackCommit:$r}' >"$state/last-success.json"
# Overwrite a disposable tag to leave an unproven dangling image.
head -c 1024 /dev/urandom >payload
docker buildx build --load --provenance=false -q -t legacy:unknown .
unknown=$(docker image inspect -f '{{.Id}}' legacy:unknown)
docker tag "lumina-crm:$(printf %040x 6)" legacy:unknown
docker image inspect "$unknown" --format '{{json .RepoTags}}'
action=cleanup-status cleanup_release
cleanup_release prebuild
jq -e '.status=="COMPLETED" and .removedPairs==1 and .removedSingles==1 and
  ([.images[]|select(.result=="REMOVED")]|length)==3 and any(.images[];.result=="CONTAINER") and
  any(.images[];.result=="SHARED") and (.prune|length)==1' "$state/last-cleanup.json"
for n in 1 2 4 5 6; do docker image inspect "lumina-crm:$(printf %040x "$n")" >/dev/null; done
for n in 3 7; do ! docker image inspect "lumina-crm:$(printf %040x "$n")" >/dev/null 2>&1 || exit 1; done
cleanup_release
jq -e '.removedPairs==0 and .removedSingles==0 and (.images|all(.result!="REMOVED"))' "$state/last-cleanup.json"
docker image inspect "$unknown" >/dev/null
goal=8
cleanup_cache_usage recent
before=$total
docker buildx prune --force --all --max-used-space 1MB
cleanup_cache_usage emergency
(( total < before ))
df -B1 /var/lib/docker

# Exercise the live df/inode check on the deliberately small private tmpfs.
(
 source "$library"
 cleanup_paths() { paths=(/var/lib/docker); }
 code=0
 cleanup_release prebuild || code=$?
 [[ $code == 3 ]]
 jq -e '.status=="CRITICAL" and .mode=="PRESSURE" and (.buildAdmitted|not) and
  (.devices|length)==2 and all(.devices[];.freeBytes<.requiredBytes)' "$state/last-cleanup.json"
)
docker image inspect "$unknown" >/dev/null
for n in 1 2 5 6; do docker image inspect "lumina-crm:$(printf %040x "$n")" >/dev/null; done
echo 'PASS real inventory, retained identities, repeat cleanup and disk admission'
