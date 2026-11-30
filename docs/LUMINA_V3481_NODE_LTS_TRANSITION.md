# Lumina CRM v3.48.2 宿主机 Node LTS 过渡

> 当前 Bash 发布入口的 v3.47.0 接入步骤见 [Bash 发布手册](PRODUCTION_BASH_RELEASE.md)。以下步骤适用于 v3.48.2 的 Node 部署器。

适用环境为 Ubuntu 26.04 x86_64。起点是 v3.47.0 源码 `03a6e5839a670c8e450d6887c949e36984876eec`，Node 24.22.1 和 npm 12.2.3。目标是最终审核、已推送并冻结在 `origin/main` 的 **v3.48.2 完整提交 SHA**。`d7b3180de0a5fc8dda7a4714976ec6bd89259627` 是已接受的实现基线，目标可以是该基线或包含本手册的已批准后继提交。

部署单元启动 `/usr/bin/node`，预检比较它与 CLI 的真实可执行路径。`adopt-runtime` 要求目标 Node 26.13.1、npm 12.2.3 和与目标 Git 对象字节一致的维护包。维护安装器以 `process.execPath` 续接宿主机锁。两者均可使用当前的 alternatives 链和 `/opt/nodejs`。旧版 npm 范围允许 12.2.3。应用容器的运行时与这些宿主路径独立。保留现有部署和维护单元、Docker 29.1.3、Compose 2.40.3、Buildx 0.30.1 与 BuildKit v0.34.1。

## 1. 建立操作记录并核对基线

管理员在已批准的维护窗口内逐段运行。冻结 `origin/main` 直至 V1 写入该次请求。维护期间暂停其他 CRM 发布和宿主机 Node 管理操作，确认没有新部署或维护作业排队。当前 Web、Worker、数据库和 Rootless Docker 继续运行。每段命令遇到失败立即停止，保留 `OPS` 中的记录。先用 `sudo -i` 进入 root Bash，再在该会话逐段执行。恢复会话时重新设置 `OPS` 并载入该次 `session.sh`。

```bash
test "$(id -u)" = 0
set -euo pipefail
umask 077
read -r -p '已审批、推送并冻结的 v3.48.2 完整 SHA: ' TARGET
[[ "$TARGET" =~ ^[0-9a-f]{40}$ ]]
export OPS
OPS="$(mktemp -d /root/lumina-v3482.XXXXXX)"
printf 'export OPS=%q TARGET=%q\n' "$OPS" "$TARGET" > "$OPS/session.sh"
cat >> "$OPS/session.sh" <<'SESSION'
export OLD_NODE_DIR=/opt/nodejs/node-v24.22.1-linux-x64
export NEW_NODE_DIR=/opt/nodejs/node-v26.13.1-linux-x64
OLD=03a6e5839a670c8e450d6887c949e36984876eec
IMPLEMENTATION=d7b3180de0a5fc8dda7a4714976ec6bd89259627
SRC=/opt/lumina-crm/source
STATE=/var/lib/lumina-crm/deployments
REVIEW="/opt/lumina-crm-v3482-$TARGET"
LAUNCHER=/usr/local/libexec/lumina-crm-storage-maintenance.mjs
RECEIPT=/usr/local/libexec/lumina-crm-host/installed.json
UNIT=lumina-crm-deploy.service
lock_paths=(/var/lib/lumina-crm/{request-admission,deploy,maintenance}.lock)
crm() { sudo -u lumina-crm -H -- /bin/sh -c 'cd /opt/lumina-crm/source && exec "$@"' sh "$@"; }
crm_git() { crm git -C "$SRC" "$@"; }
v1() { crm /usr/bin/node "$SRC/scripts/deploy-production.mjs" "$@"; }
check_ref() {
  local remote head
  remote="$(crm_git ls-remote --exit-code origin refs/heads/main)"
  head="$(crm_git rev-parse origin/main)"
  test "$remote" = "$(printf '%s\trefs/heads/main' "$TARGET")" && test "$head" = "$TARGET"
}
check_source() {
  local head branch changes
  head="$(crm_git rev-parse HEAD)"
  branch="$(crm_git branch --show-current)"
  changes="$(crm_git status --porcelain=v1 --untracked-files=all)"
  test "$head" = "$1" && test "$branch" = main && test -z "$changes"
}
idle() {
  local jobs
  test ! -e "$STATE/request.json" && test ! -L "$STATE/request.json" || return 1
  test "$(systemctl show "$UNIT" -p LoadState --value)" = loaded || return 1
  test "$(systemctl show "$UNIT" -p ActiveState --value)" = inactive || return 1
  test "$(systemctl show "$UNIT" -p Result --value)" = success || return 1
  test "$(systemctl show "$UNIT" -p MainPID --value)" = 0 || return 1
  test "$(systemctl show "$UNIT" -p ControlPID --value)" = 0 || return 1
  jobs="$(systemctl list-jobs --no-legend --no-pager)" || return 1
  awk '$2 ~ /^lumina-crm-(deploy|storage-prepare|storage-cleanup|build-cache-cleanup)\.service$/ {busy=1}
       END {exit busy}' <<< "$jobs"
}
lock_snapshot() {
  local uid file mode
  uid="$(id -u lumina-crm)" || return 1
  for file in "${lock_paths[@]}"; do
    [[ -f "$file" && ! -L "$file" && "$(realpath -e "$file")" == "$file" ]] || return 1
    test "$(stat -c %u "$file")" = "$uid" || return 1
    mode="$(stat -c %a "$file")" || return 1
    (( (8#$mode & 022) == 0 )) || return 1
    stat -c '%n %d:%i %u %a' "$file" || return 1
  done
}
locked() {
  lock_snapshot > "$OPS/locks.now" || return 1
  cmp "$OPS/locks.before" "$OPS/locks.now" || return 1
  /usr/bin/flock -nx -E 73 "${lock_paths[0]}" \
    /usr/bin/flock -nx -E 73 "${lock_paths[1]}" \
    /usr/bin/flock -nx -E 73 "${lock_paths[2]}" \
    /bin/bash --noprofile --norc -eu -o pipefail -c '
      . "$OPS/session.sh"
      lock_snapshot > "$OPS/locks.held"
      cmp "$OPS/locks.before" "$OPS/locks.held"
      "$NEW_NODE_DIR/bin/node" --input-type=module -e '\''
        const [root,...locks]=process.argv.slice(1);
        const {hostLocksHeld}=await import(root+"/deploy/libexec/lumina-host-upgrade.mjs");
        if(!hostLocksHeld(locks)) process.exit(1);
      '\'' "$REVIEW" "${lock_paths[@]}"
      . /dev/stdin
    '
}
no_mount_below() {
  local mounts
  mounts="$(findmnt -rn -o TARGET)" || return 1
  awk -v root="$1" '$0==root || index($0,root "/")==1 {found=1; print}
                  END {exit found}' <<< "$mounts"
}
maintenance_state() {
  local file
  for file in "$LAUNCHER" "$RECEIPT"; do
    if [[ -e "$file" || -L "$file" ]]; then
      [[ -f "$file" && ! -L "$file" && "$(stat -c %u "$file")" == 0 ]] || return 1
      sha256sum "$file" || return 1
    else
      printf 'ABSENT %s\n' "$file"
    fi
  done
}
runtime_versions() {
  local version="$1" directory="$2" command physical effective unit_path
  for command in node npm npx; do
    physical="$(realpath -e "/usr/bin/$command")" || return 1
    effective="$(crm /bin/sh -c 'command -v "$1"' sh "$command")" || return 1
    [[ "$physical" == "$directory/"* ]] || return 1
    test "$(realpath -e "$effective")" = "$physical" || return 1
    if [[ -s "$OPS/unit-path" ]]; then
      unit_path="$(cat "$OPS/unit-path")" || return 1
      effective="$(crm env PATH="$unit_path" /bin/sh -c 'command -v "$1"' sh "$command")" || return 1
      test "$(realpath -e "$effective")" = "$physical" || return 1
    fi
  done
  test "$(crm /usr/bin/node --version)" = "$version" &&
    test "$(crm /usr/bin/npm --version)" = 12.2.3 &&
    test "$(crm /usr/bin/npx --version)" = "$(if test "$version" = v24.22.1; then cat "$OPS/npx.before"; else printf 12.2.3; fi)"
}
accepted_evidence() {
  crm /usr/bin/node --input-type=module -e '
    const [root,source,version]=process.argv.slice(1);
    const {runtimeAdoptionEvidence,assertNoIncompleteLegacyArchives,assertNoIncompleteSourceAdoptions}
      =await import(root+"/scripts/lib/legacy-transition-host.mjs");
    assertNoIncompleteLegacyArchives();
    assertNoIncompleteSourceAdoptions();
    console.log(JSON.stringify(runtimeAdoptionEvidence({source,version})));
  ' "$REVIEW" "$1" "$2"
}
SESSION
. "$OPS/session.sh"
printf '操作记录目录 %s\n' "$OPS"

. /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 26.04 && "$(uname -m)" == x86_64 ]]
test "$(realpath -e /opt/nodejs)" = /opt/nodejs
test "$(realpath -e "$OLD_NODE_DIR")" = "$OLD_NODE_DIR"
test ! -L "$OLD_NODE_DIR"
stat -c '%d:%i' "$OLD_NODE_DIR" > "$OPS/node24.inode"
crm /usr/bin/npx --version > "$OPS/npx.before"
runtime_versions v24.22.1 "$OLD_NODE_DIR"
case "$(crm_git remote get-url origin)" in
  git@github.com:kewtgh/crm.git|https://github.com/kewtgh/crm.git) ;;
  *) exit 1 ;;
esac
check_source "$OLD"
crm_git fetch origin main
check_ref
crm_git merge-base --is-ancestor "$OLD" "$TARGET"
crm_git merge-base --is-ancestor "$IMPLEMENTATION" "$TARGET"
test "$(crm_git show "$TARGET:package.json" | /usr/bin/node -p \
  'JSON.parse(require("node:fs").readFileSync(0,"utf8")).version')" = 3.48.2
idle
lock_snapshot > "$OPS/locks.before"
systemctl show "$UNIT" -p ExecStart -p NeedDaemonReload -p DropInPaths -p FragmentPath > "$OPS/unit.before"
v1 status > "$OPS/v1-status.before"
v1 host-check > "$OPS/host-before.json"
rc=0
v1 host-check --target="$TARGET" > "$OPS/target-before.json" || rc=$?
test "$rc" = 1
/usr/bin/node -e '
  const r=require(process.argv[1]);
  const blockers=r.diagnostics.filter(d=>d.blocking).map(d=>d.component).sort().join(",");
  if(r.targetCommit!==process.argv[2]||blockers!=="node,systemd.node") process.exit(1);
' "$OPS/target-before.json" "$TARGET"
sha256sum "$STATE/last-success.json" "$STATE/latest.json" > "$OPS/deploy-state.before"
```

旧版完整预检须通过，目标预查只有 `node` 和 `systemd.node` 两行阻断。以 `$OPS/unit.before` 核对已加载单元使用 `/usr/bin/node`，无 drop-in 或待 reload。审核 systemd 管理器、单元和 `/etc/lumina-crm/deploy.env` 的实际 PATH，保存有效值供切换前后核验。保留路径和摘要，凭据留在服务器。

```bash
systemd-path search-binaries-default
systemctl show "$UNIT" -p ExecSearchPath -p EnvironmentFiles -p UnsetEnvironment
systemctl show-environment | awk '/^PATH=/'
systemctl show "$UNIT" -p Environment --value | python3 -c '
import shlex,sys
for entry in shlex.split(sys.stdin.read()):
    if entry.startswith("PATH="): print(entry)
'
awk '/^[[:space:]]*PATH[[:space:]]*=/' /etc/lumina-crm/deploy.env
read -r -p '已核对的部署服务有效 PATH（无覆盖时使用上述默认值）: ' unit_path
test -n "$unit_path"
printf '%s\n' "$unit_path" > "$OPS/unit-path"
runtime_versions v24.22.1 "$OLD_NODE_DIR"
```

核查 HunterAI 及其他共用宿主机服务的宿主管理入口。Docker 内已观察到的进程只能证明容器内的运行方式。逐项核对启用的 systemd system/user unit、timers、cron、宿主管理与发布脚本、操作员环境以及指向旧目录的 bind mount。绝对旧路径和依赖默认 Node 的调用都要复查。将确认过的宿主配置和脚本路径逐行记录到 `$OPS/consumer-paths`，后续用于清理前复核。发现依赖旧运行时或无法读取相关入口时，暂停切换。

```bash
systemctl list-unit-files --type=service --type=timer --no-pager > "$OPS/host-unit-files"
systemctl list-timers --all --no-pager > "$OPS/host-timers"
for directory in /etc/systemd/system /etc/systemd/user /etc/cron.d /var/spool/cron; do
  if test -d "$directory"; then
    find "$directory" -maxdepth 3 \( -type f -o -type l \) -print
  fi
done > "$OPS/host-entrypoints"
# 审核版清单需再逐行补齐实际用户 unit、cron、管理脚本与启动配置路径。
cp -- "$OPS/host-entrypoints" "$OPS/consumer-paths"
if test -f /etc/crontab; then printf '%s\n' /etc/crontab >> "$OPS/consumer-paths"; fi
```

## 2. 验证并暂存唯一的 Node 26 安装

使用受信任的 Node.js 发布签名 keyring。先独立核对 releaser 指纹。以下下载位于 root 专用记录目录，运行时仍安装到 `/opt/nodejs`。已存在的 Node 26 目录走验真分支。

```bash
read -r -p '已审核 Node.js 发布 keyring 的绝对路径: ' keyring
[[ "$keyring" == /* && -f "$keyring" && -r "$keyring" ]]
archive="$OPS/node-v26.13.1-linux-x64.tar.xz"
npm_archive="$OPS/npm-12.2.3.tgz"
curl --fail --location --proto '=https' --proto-redir '=https' \
  -o "$archive" https://nodejs.org/dist/v26.13.1/node-v26.13.1-linux-x64.tar.xz
curl --fail --location --proto '=https' --proto-redir '=https' \
  -o "$OPS/node-sums.asc" https://nodejs.org/dist/v26.13.1/SHASUMS256.txt.asc
gpgv --keyring "$keyring" --status-fd 1 --output "$OPS/node-sums" "$OPS/node-sums.asc" \
  > "$OPS/node-signature"
awk -v fingerprint=5BE8A3F6C8A5C01D106C0AD820B1A390B168D356 \
  '$1=="[GNUPG:]" && $2=="VALIDSIG" && ($3==fingerprint || $NF==fingerprint) {valid=1}
   END {exit !valid}' "$OPS/node-signature"
(cd "$OPS"; awk -v f="${archive##*/}" '$2==f {print; n++} END {exit n!=1}' node-sums |
  sha256sum --check --strict -)

curl --fail --location --proto '=https' --proto-redir '=https' \
  -o "$npm_archive" https://registry.npmjs.org/npm/-/npm-12.2.3.tgz
expected='ovmNRRe76Jvcp1E6iOePQ6H9Zr4XMOrqgfaeGNhtRvP3XSl2Lo/a9C1N5/jRlLLrsqCem/omgGdZHpZ5a6yn1Q=='
test "$(openssl dgst -sha512 -binary "$npm_archive" | openssl base64 -A)" = "$expected"
sha256sum "$archive" "$npm_archive" > "$OPS/runtime-archives.sha256"

for path in /opt /opt/nodejs; do
  test "$(realpath -e "$path")" = "$path"
  test "$(stat -c %u "$path")" = 0
  mode="$(stat -c %a "$path")"
  (( (8#$mode & 022) == 0 ))
done
if [[ ! -e "$NEW_NODE_DIR" && ! -L "$NEW_NODE_DIR" ]]; then
  (umask 022; tar --no-same-owner --no-same-permissions --keep-old-files \
    -xJf "$archive" -C /opt/nodejs)
fi
```

检查暂存目录的文件内容及权限，再运行二进制。官方 Node 26.13.1 包内的 npm 是 11.20.0。若暂存目录仍为该原版，核对后仅替换同一目录内的 npm 子树。已为 12.2.3 的安装只验真。校验失败时保留现场和旧运行时。

```bash
cat > "$OPS/verify-runtime.py" <<'PY'
import hashlib
import json
import stat
import sys
import tarfile
from pathlib import Path, PurePosixPath

root, node_archive, npm_archive = map(Path, sys.argv[1:])
npm = Path("lib/node_modules/npm")

def check(condition, path):
    if not condition:
        raise SystemExit(f"Unexpected staged runtime entry: {path}")

check(root.resolve(strict=True) == root, root)
seen = {Path(".")}
for path in (root, *root.rglob("*")):
    mode = path.lstat()
    check(mode.st_uid == 0, path)
    if path.is_symlink():
        check(path.resolve(strict=True).is_relative_to(root), path)
    else:
        check((stat.S_ISDIR(mode.st_mode) or stat.S_ISREG(mode.st_mode))
              and not mode.st_mode & 0o7022, path)

def compare(archive, prefix, dest=Path("."), skip_npm=False):
    with tarfile.open(archive) as stream:
        for member in stream:
            source = PurePosixPath(member.name)
            check(source.parts and source.parts[0] == prefix and ".." not in source.parts, source)
            relative = dest.joinpath(*source.parts[1:])
            if skip_npm and relative.is_relative_to(npm):
                continue
            path = root / relative
            seen.update((relative, *relative.parents))
            if member.isdir():
                check(path.is_dir() and not path.is_symlink(), path)
            elif member.issym():
                expected = (path.parent / member.linkname).resolve(strict=True)
                check(path.is_symlink() and expected.is_relative_to(root)
                      and path.resolve(strict=True) == expected, path)
            else:
                check(member.isfile() and path.is_file() and not path.is_symlink(), path)
                with stream.extractfile(member) as original, path.open("rb") as installed:
                    check(hashlib.file_digest(original, "sha256").digest()
                          == hashlib.file_digest(installed, "sha256").digest(), path)

version = json.loads((root / npm / "package.json").read_text())["version"]
check(version in {"11.20.0", "12.2.3"}, version)
compare(node_archive, root.name, skip_npm=version == "12.2.3")
if version == "12.2.3":
    compare(npm_archive, "package", npm)
for path in root.rglob("*"):
    check(path.relative_to(root) in seen, path)
print(version)
PY
staged_npm="$(python3 "$OPS/verify-runtime.py" "$NEW_NODE_DIR" "$archive" "$npm_archive")"
if test "$staged_npm" = 11.20.0; then
  # 已完成签名及原版目录读回。Node 24 仍是当前 alternatives 选择。
  runtime_versions v24.22.1 "$OLD_NODE_DIR"
  npm_dir="$NEW_NODE_DIR/lib/node_modules/npm"
  test "$(realpath -e "$npm_dir")" = "$npm_dir"
  test "$npm_dir" = /opt/nodejs/node-v26.13.1-linux-x64/lib/node_modules/npm
  no_mount_below "$npm_dir"
  rm -rf --one-file-system --preserve-root=all -- "$npm_dir"
  (umask 022; mkdir -- "$npm_dir"
   tar --no-same-owner --no-same-permissions --strip-components=1 -xzf "$npm_archive" -C "$npm_dir")
fi
test "$(python3 "$OPS/verify-runtime.py" "$NEW_NODE_DIR" "$archive" "$npm_archive")" = 12.2.3
for name in node npm npx; do
  version="$(crm env PATH="$NEW_NODE_DIR/bin:/usr/bin:/bin" "$NEW_NODE_DIR/bin/$name" --version)"
  case "$name" in
    node) test "$version" = v26.13.1 ;;
    *) test "$version" = 12.2.3 ;;
  esac
done
```

[Node v26.13.1 发布](https://nodejs.org/en/blog/release/v26.13.1) · [官方二进制签名校验](https://github.com/nodejs/node#verifying-binaries) · [npm 12.2.3 发布](https://github.com/npm/cli/releases/tag/v12.2.3) · [固定 npm 注册表元数据](https://registry.npmjs.org/npm/12.2.3)

## 3. 记录 alternatives 和受审维护包

下面的工具仅写入本次 root 操作目录。它从 `--query` 读取管理组，而不是假定组名叫 `node`、`npm` 或 `npx`。独立组、混合分组和 master/slave 使用同一套操作。原始输出记录了组、通用链接、slave、目标、优先级和 auto/manual 模式。切换后手动固定 Node 26，回退恢复原选择和原模式。其他已注册候选保留。 [alternatives `--query` 和管理命令](https://manpages.debian.org/trixie/dpkg/update-alternatives.1.en.html)

```bash
cat > "$OPS/alternatives.py" <<'PY'
import json
import os
import subprocess
import sys
from pathlib import Path

ops, old, new = (Path(os.environ[key]) for key in ("OPS", "OLD_NODE_DIR", "NEW_NODE_DIR"))
plan_path = ops / "alternatives.json"
commands = {f"/usr/bin/{name}" for name in ("node", "npm", "npx")}
env = {k: v for k, v in os.environ.items() if k not in {"DPKG_ROOT", "DPKG_ADMINDIR"}}
env["LC_ALL"] = "C"

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def alt(*args):
    return subprocess.check_output(["/usr/bin/update-alternatives", *args], env=env, text=True)

def query(name):
    raw = alt("--query", name)
    blocks = []
    for text in raw.strip().split("\n\n"):
        row = {"Slaves": {}}
        for line in text.splitlines():
            if line.startswith(" "):
                slave, target = line.strip().split(maxsplit=1)
                row["Slaves"][slave] = target
            else:
                key, value = line.split(":", 1)
                if key != "Slaves":
                    row[key] = value.strip()
        blocks.append(row)
    return raw, blocks[0], {row["Alternative"]: row for row in blocks[1:]}

def groups():
    return [query(line.split(maxsplit=2)[0]) for line in alt("--get-selections").splitlines()]

def under(path, root):
    return Path(path).resolve().is_relative_to(root)

def targets(row):
    return [row["Alternative"], *row["Slaves"].values()]

def generic_path(path):
    return str(Path(path).parent.resolve() / Path(path).name)

def verify_links(header, choice):
    links = [(header["Name"], header["Link"], choice["Alternative"])]
    links += [(name, header["Slaves"][name], path) for name, path in choice["Slaves"].items()]
    for name, link, path in links:
        generic = Path(link)
        intermediate = Path("/etc/alternatives") / name
        require(generic.is_symlink() and Path(os.path.abspath(generic.parent.resolve() / os.readlink(generic))) == intermediate
                and intermediate.is_symlink() and Path(os.readlink(intermediate)) == Path(path)
                and generic.resolve(strict=True) == Path(path).resolve(strict=True), f"Link drift: {link}")

def snapshot():
    items, seen = [], set()
    for raw, header, rows in groups():
        generic = {generic_path(p) for p in (header["Link"], *header["Slaves"].values())}
        owned = generic & commands
        old_rows = [key for key, row in rows.items() if any(under(p, old) for p in targets(row))]
        if not owned:
            require(not old_rows, f"Additional group references Node 24: {header['Name']}")
            continue
        require(not owned & seen and header["Status"] in {"auto", "manual"}, str(header))
        seen.update(owned)
        current = rows[header["Value"]]
        verify_links(header, current)
        require(all(under(p, old) for key in old_rows for p in targets(rows[key])),
                f"Mixed runtime choices in {header['Name']}")
        def replacement(path):
            require(Path(path).is_relative_to(old) and Path(path).resolve(strict=True).is_relative_to(old),
                    f"Unreviewed Node 24 path: {path}")
            candidate = new / Path(path).relative_to(old)
            require(candidate.is_file() and candidate.resolve(strict=True).is_relative_to(new),
                    f"No verified Node 26 counterpart: {candidate}")
            return str(candidate)
        desired = {"Alternative": replacement(current["Alternative"]), "Priority": current["Priority"],
                   "Slaves": {name: replacement(path) for name, path in current["Slaves"].items()}}
        matching = [row for row in rows.values()
                    if Path(row["Alternative"]).resolve() == Path(desired["Alternative"]).resolve()]
        require(len(matching) <= 1, f"Multiple Node 26 targets: {header['Name']}")
        if matching:
            registered = matching[0]
            resolve_slaves = lambda row: {k: Path(p).resolve(strict=True) for k, p in row["Slaves"].items()}
            require(resolve_slaves(registered) == resolve_slaves(desired)
                    and all(under(p, new) for p in targets(registered)), f"Existing Node 26 slave drift: {header['Name']}")
            desired = registered
        items.append({"header": header, "before": rows, "new": desired, "old": old_rows, "raw": raw})
    require(seen == commands, "Incomplete /usr/bin/node, npm, npx alternatives inventory")
    items.sort(key=lambda item: "/usr/bin/node" in
               {generic_path(p) for p in (item["header"]["Link"], *item["header"]["Slaves"].values())})
    with plan_path.open("x") as file:
        json.dump(items, file, indent=2)
    print("Reviewed alternatives groups:", ", ".join(r["header"]["Name"] for r in items))

def inspect(item, mode):
    saved, before, desired = item["header"], item["before"], item["new"]
    _, current, rows = query(saved["Name"])
    require(all(current[k] == saved[k] for k in ("Link", "Slaves")), f"Group drift: {saved['Name']}")
    choices = {**before, desired["Alternative"]: desired}
    missing = set(before) - set(rows)
    require(all(choices.get(key) == value for key, value in rows.items())
            and (not missing or (mode == "retire" and missing <= set(item["old"]))),
            f"Candidate drift: {saved['Name']}")
    if mode == "switch":
        require(current == saved and rows == before, f"State changed: {saved['Name']}")
    elif mode in {"verify", "retire"}:
        require(current["Status"] == "manual" and current["Value"] == desired["Alternative"],
                f"Node 26 is not selected: {saved['Name']}")
    else:
        require(current["Status"] in {saved["Status"], "manual"}
                and current["Value"] in {saved["Value"], desired["Alternative"]},
                f"Unexpected selection: {saved['Name']}")
    verify_links(current, rows[current["Value"]])
    return rows

mode = sys.argv[1]
if mode == "snapshot":
    snapshot()
    raise SystemExit(0)
require(mode in {"switch", "verify", "restore", "retire"}, "Unknown alternatives operation")
items = json.loads(plan_path.read_text())
observed = [inspect(item, mode) for item in items]
if mode == "switch":
    for item in items:
        header, desired, before = item["header"], item["new"], item["before"]
        name = header["Name"]
        alt("--set", name, header["Value"])
        if desired["Alternative"] not in before:
            args = ["--install", header["Link"], name, desired["Alternative"], desired["Priority"]]
            for slave, path in desired["Slaves"].items():
                args += ["--slave", header["Slaves"][slave], slave, path]
            alt(*args)
    for item in items:
        alt("--set", item["header"]["Name"], item["new"]["Alternative"])
    for item in items:
        inspect(item, "verify")
elif mode == "restore":
    for item, rows in zip(items, observed):
        header, target = item["header"], item["new"]["Alternative"]
        name = header["Name"]
        alt("--set", name, header["Value"])
        if target in rows and target not in item["before"]:
            alt("--remove", name, target)
        if header["Status"] == "auto":
            alt("--auto", name)
        _, readback, alternatives = query(name)
        require(readback == header and alternatives == item["before"], f"Rollback drift: {name}")
        verify_links(readback, alternatives[header["Value"]])
elif mode == "retire":
    for item, rows in zip(items, observed):
        for target in item["old"]:
            if target in rows:
                alt("--remove", item["header"]["Name"], target)
    for item in items:
        inspect(item, "retire")
    for _, header, rows in groups():
        require(not any(under(p, old) for row in rows.values() for p in targets(row)),
                f"Old runtime remains registered: {header['Name']}")
print(f"Alternatives {mode} verified")
PY
python3 "$OPS/alternatives.py" snapshot
python3 -m json.tool "$OPS/alternatives.json"
```

审核 `raw` 和 `new` 后再执行切换。已有 Node 26 注册项会保留其优先级并复用。若发现混合运行时、缺少对应的 slave 文件或别的组仍引用 Node 24，先核对这些实际依赖。

从已审核目标 Git 对象读取原始 blob。此暂存只包含接入工具与维护包，不含运行时。通过字节比较核对所有文件，再以实际暂存的 Node 26 生成现有安装器的计划。

```bash
check_ref
test ! -e "$REVIEW"
test ! -L "$REVIEW"
install -d -m0755 "$REVIEW"
crm_git ls-tree -r --name-only "$TARGET" -- scripts deploy/libexec > "$OPS/review-files"
test -s "$OPS/review-files"
while IFS= read -r file; do
  case "$file" in scripts/*|deploy/libexec/*) ;; *) exit 1 ;; esac
  [[ "$file" != *'/../'* ]]
  install -d -m0755 "$REVIEW/$(dirname "$file")"
  crm_git cat-file blob "$TARGET:$file" > "$REVIEW/$file"
  chmod 0644 "$REVIEW/$file"
  test "$(git hash-object --no-filters "$REVIEW/$file")" = "$(crm_git rev-parse "$TARGET:$file")"
done < "$OPS/review-files"
crm test -r "$REVIEW/scripts/deploy-legacy-transition.mjs"
accepted_evidence "$OLD" 3.47.0 > "$OPS/accepted.before.json"
if test -d /var/log/lumina-crm-host-install; then
  find /var/log/lumina-crm-host-install -maxdepth 1 -type f -name '*.json' -print0 |
    xargs -0r /usr/bin/node -e 'if(process.argv.slice(1).some(f=>require(f).stage!=="COMPLETE"))process.exit(1)'
fi
maintenance_state > "$OPS/maintenance.before"

for role in launcher receipt; do
  live="$LAUNCHER"
  if test "$role" = receipt; then live="$RECEIPT"; fi
  if [[ -e "$live" || -L "$live" ]]; then
    [[ -f "$live" && ! -L "$live" && "$(stat -c %u "$live")" == 0 ]]
    cp -p -- "$live" "$OPS/$role.before"
    sha256sum "$OPS/$role.before" > "$OPS/$role.sha256"
  else
    touch "$OPS/$role.was-absent"
  fi
done

"$NEW_NODE_DIR/bin/node" "$REVIEW/scripts/install-host-maintenance.mjs" |
  tee "$OPS/install-plan.json"
```

审核计划中的旧 launcher、目标 bundle、文件摘要及 `approvalSha256`。保留原维护 bundle 和安装日志。

## 4. 在 3 把锁内切换 alternatives 并安装维护包

保持冻结。锁冲突的退出码是 73，停止并核对现有操作。下列段落仍要求 v3.47.0 源码和原始已接受发布。

```bash
read -r -p '已审核维护安装 approvalSha256: ' INSTALL_APPROVAL
[[ "$INSTALL_APPROVAL" =~ ^[0-9a-f]{64}$ ]]
export INSTALL_APPROVAL
printf '%s\n' "$INSTALL_APPROVAL" > "$OPS/install.approval"
locked <<'LOCKED'
idle
check_source "$OLD"
check_ref
sha256sum --check "$OPS/deploy-state.before"
accepted_evidence "$OLD" 3.47.0 > "$OPS/accepted.locked.json"
cmp "$OPS/accepted.before.json" "$OPS/accepted.locked.json"
runtime_versions v24.22.1 "$OLD_NODE_DIR"
systemctl show "$UNIT" -p ExecStart -p NeedDaemonReload -p DropInPaths -p FragmentPath > "$OPS/unit.locked"
cmp "$OPS/unit.before" "$OPS/unit.locked"
maintenance_state > "$OPS/maintenance.locked"
cmp "$OPS/maintenance.before" "$OPS/maintenance.locked"

python3 "$OPS/alternatives.py" switch
runtime_versions v26.13.1 "$NEW_NODE_DIR"
/usr/bin/node "$REVIEW/scripts/install-host-maintenance.mjs" --approve="$INSTALL_APPROVAL" |
  tee "$OPS/install-complete.json"
/usr/bin/node -e '
  const r=require(process.argv[1]), plan=require(process.argv[2]);
  if(r.stage!=="COMPLETE"||r.bundleDigest!==plan.bundleDigest) process.exit(1);
' "$RECEIPT" "$OPS/install-plan.json"
maintenance_state > "$OPS/maintenance.after"
idle
check_source "$OLD"
sha256sum --check "$OPS/deploy-state.before"
LOCKED
```

退出锁后，继续保持冻结。源码仍在 v3.47.0。下一节由 `adopt-runtime` 取得三把锁并建立接入记录。

## 5. 生成接入计划并批准

计划会核对目标完整预检、Node/npm 的精确版本、实际维护包摘要、确定的系统状态和已接受发布。接入审批与安装审批分别记录。保留原批准摘要和 UUID 以便恢复。

```bash
check_source "$OLD"
check_ref
idle
crm /usr/bin/node "$REVIEW/scripts/deploy-legacy-transition.mjs" \
  adopt-runtime --target="$TARGET" | tee "$OPS/adoption-plan.json"
read -r -p '已审核接入 approvalSha256: ' ADOPTION_APPROVAL
[[ "$ADOPTION_APPROVAL" =~ ^[0-9a-f]{64}$ ]]
OPERATION="$(cat /proc/sys/kernel/random/uuid)"
printf '%s\n' "$ADOPTION_APPROVAL" > "$OPS/adoption.approval"
printf '%s\n' "$OPERATION" > "$OPS/adoption.operation"
check_ref
crm /usr/bin/node "$REVIEW/scripts/deploy-legacy-transition.mjs" adopt-runtime \
  --target="$TARGET" --approve="$ADOPTION_APPROVAL" --operation="$OPERATION" |
  tee "$OPS/adoption-complete.json"
/usr/bin/node -e '
  const r=require(process.argv[1]);
  if(r.stage!=="COMPLETE"||r.target!==process.argv[2]||r.applicationDeploymentStarted!==false
     ||r.requestCreated!==false)process.exit(1);
' "$OPS/adoption-complete.json" "$TARGET"
check_source "$TARGET"
idle
sha256sum --check "$OPS/deploy-state.before"
```

接入回执位于 `$STATE/source-adoption-$OPERATION.json`。接入前的任何源码快进必须由上述审批命令完成。

## 6. 完整预检、常规预检与一次 V1 发布

两种范围都须为 `ready: true`，无阻断行。与旧环境核对 Docker、Compose、Buildx 版本及实际 BuildKit image。以下 `builder-plan` 只读检查已安装的维护程序和 CRM Rootless builder。审核报告即可。

```bash
check_source "$TARGET"
check_ref
idle
runtime_versions v26.13.1 "$NEW_NODE_DIR"
v1 host-check --target="$TARGET" | tee "$OPS/host-full.json"
v1 host-check --scope=deployment --target="$TARGET" | tee "$OPS/host-deployment.json"

 /usr/bin/node -e '
  const [before,full,deployment,target,digest]=process.argv.slice(1);
  const read=file=>require(file);
  const row=(r,component)=>r.diagnostics.find(d=>d.component===component);
  const base=read(before), next=read(full), limited=read(deployment);
  if([next,limited].some(r=>!r.ready||r.targetCommit!==target||r.diagnostics.some(d=>d.blocking))) process.exit(1);
  if(row(next,"maintenance.bundle")?.current?.digest!==read(digest).bundleDigest) process.exit(1);
  for(const name of ["docker","compose","buildx"])
    if(row(next,name)?.normalized!==row(base,name)?.normalized) process.exit(1);
  if(row(next,"buildkit.daemon")?.current?.image!=="moby/buildkit:v0.34.1"
     ||row(base,"buildkit.daemon")?.current?.image!=="moby/buildkit:v0.34.1") process.exit(1);
' "$OPS/host-before.json" "$OPS/host-full.json" "$OPS/host-deployment.json" "$TARGET" "$OPS/install-plan.json"
crm env -u DOCKER_CONTEXT DOCKER_HOST="unix:///run/user/$(id -u lumina-crm)/docker.sock" \
  DOCKER_CONFIG=/var/lib/lumina-crm/docker-config BUILDX_CONFIG=/var/lib/lumina-crm/docker-config/buildx \
  /usr/bin/node "$LAUNCHER" builder-plan > "$OPS/maintenance-readonly.before-release.json"
```

管理员再次审核远端冻结和已接受业务基线。执行一次 `start`，让 V1 生成新的请求。保留输出和该请求的 ID。V1 按既有流程验证、运行必要迁移、切换镜像与接受发布。

```bash
check_ref
check_source "$TARGET"
idle
sha256sum --check "$OPS/deploy-state.before"
(set -o noclobber; printf '%s\n' "$TARGET" > "$OPS/v1-start.intent")
v1 start | tee "$OPS/release.log"
v1 status | tee "$OPS/release-status"
```

若中断或状态变为 pending，转第 7 节。发布成功后，保存服务归档、Web/Worker 健康与 edge 验收证据，执行经批准的业务读回。以下只读复核要求 `last-success` 和已归档终态属于同一请求。保留两种预检及维护报告用于最终清理。

```bash
idle
check_source "$TARGET"
accepted_evidence "$TARGET" 3.48.2 > "$OPS/accepted.after.json"
/usr/bin/node -e '
  const [state,target]=process.argv.slice(1), a=require(state+"/last-success.json"), r=require(state+"/latest.json");
  if(a.version!=="3.48.2"||a.commit!==target||r.targetCommit!==target||r.result!=="SUCCESS"
     ||r.applicationAccepted!==true||r.requestId!==a.requestId||!r.requestArchived
     ||!r.finalizationComplete)process.exit(1);
' "$STATE" "$TARGET"
sha256sum "$STATE/last-success.json" "$STATE/latest.json" > "$OPS/deploy-state.accepted"
v1 host-check --target="$TARGET" | tee "$OPS/host-after-full.json"
v1 host-check --scope=deployment --target="$TARGET" | tee "$OPS/host-after-deployment.json"
crm env -u DOCKER_CONTEXT DOCKER_HOST="unix:///run/user/$(id -u lumina-crm)/docker.sock" \
  DOCKER_CONFIG=/var/lib/lumina-crm/docker-config BUILDX_CONFIG=/var/lib/lumina-crm/docker-config/buildx \
  /usr/bin/node "$LAUNCHER" builder-plan > "$OPS/maintenance-readonly.after-release.json"
```

## 7. 停止、续接与回退

发生锁忙、身份或摘要不符、未完成请求、非预期 systemd 状态或进程仍依赖旧路径时，保留冻结与记录。先判断已走到哪个阶段。

### 维护安装或接入已留 intent

维护安装日志位于 `/var/log/lumina-crm-host-install/`。用原批准摘要和原操作 UUID 续接。接入使用 `OPS` 保存的原批准摘要和 UUID。只在尚未提交正常 V1 请求时执行这些续接命令。

```bash
test ! -e "$OPS/v1-start.intent"
read -r -p '原维护安装 operationId: ' INSTALL_OPERATION
[[ "$INSTALL_OPERATION" =~ ^[0-9a-f-]{36}$ ]]
export INSTALL_OPERATION
INSTALL_APPROVAL="$(cat "$OPS/install.approval")"
export INSTALL_APPROVAL
locked <<'LOCKED'
idle
check_source "$OLD"
sha256sum --check "$OPS/deploy-state.before"
runtime_versions v26.13.1 "$NEW_NODE_DIR"
/usr/bin/node "$REVIEW/scripts/install-host-maintenance.mjs" \
  --approve="$INSTALL_APPROVAL" --resume="$INSTALL_OPERATION" | tee "$OPS/install-complete.json"
maintenance_state > "$OPS/maintenance.after"
LOCKED
```

```bash
test ! -e "$OPS/v1-start.intent"
check_ref
crm /usr/bin/node "$REVIEW/scripts/deploy-legacy-transition.mjs" adopt-runtime \
  --target="$TARGET" --approve="$(cat "$OPS/adoption.approval")" \
  --operation="$(cat "$OPS/adoption.operation")" | tee "$OPS/adoption-complete.json"
check_source "$TARGET"
```

源码已快进但回执写入中断时，使用原命令读回并补记。挂起的接入在完整核实前保持原状。

### 正常 V1 请求提交前退回

仅在管理员独立批准、没有待恢复的 intent、业务状态未变，且没有 `v1-start.intent` 时执行。逐个恢复原 alternatives 选择与 auto/manual 模式。安装前就已注册的候选保留。维护文件仅接受记录中已审核的原始或目标字节，随后写回捕获的原文件。旧 Node 24 目录仍在原处。

```bash
locked <<'LOCKED'
test ! -e "$OPS/v1-start.intent"
idle
sha256sum --check "$OPS/deploy-state.before"
head="$(crm_git rev-parse HEAD)"
case "$head" in "$OLD"|"$TARGET") ;; *) exit 1 ;; esac
check_source "$head"
if test "$head" = "$TARGET"; then
  receipt="$STATE/source-adoption-$(cat "$OPS/adoption.operation").json"
  /usr/bin/node -e 'if(require(process.argv[1]).stage!=="COMPLETE")process.exit(1)' "$receipt"
fi
find "$STATE" -maxdepth 1 -type f -name 'source-adoption-*.json' -print0 |
  xargs -0r /usr/bin/node -e 'if(process.argv.slice(1).some(f=>require(f).stage!=="COMPLETE"))process.exit(1)'

maintenance_state > "$OPS/maintenance.rollback-current"
for live in "$LAUNCHER" "$RECEIPT"; do
  line="$(awk -v f="$live" '$NF==f' "$OPS/maintenance.rollback-current")"
  test -n "$line"
  if grep -Fxq -- "$line" "$OPS/maintenance.before"; then continue; fi
  test -f "$OPS/maintenance.after"
  grep -Fxq -- "$line" "$OPS/maintenance.after"
done

python3 "$OPS/alternatives.py" restore
runtime_versions v24.22.1 "$OLD_NODE_DIR"
for role in launcher receipt; do
  live="$LAUNCHER"
  if test "$role" = receipt; then live="$RECEIPT"; fi
  if test -f "$OPS/$role.before"; then
    sha256sum --check "$OPS/$role.sha256"
    tmp="$(mktemp "$(dirname "$live")/.lumina-restore.XXXXXX")"
    cp -p -- "$OPS/$role.before" "$tmp"
    mv -T -- "$tmp" "$live"
  else
    test -f "$OPS/$role.was-absent"
    if test -e "$live"; then rm -- "$live"; fi
  fi
done
maintenance_state > "$OPS/maintenance.restored"
cmp "$OPS/maintenance.before" "$OPS/maintenance.restored"
if test "$head" = "$TARGET"; then
  crm_git reset --keep "$OLD"
fi
check_source "$OLD"
sha256sum --check "$OPS/deploy-state.before"
LOCKED
v1 host-check
runtime_versions v24.22.1 "$OLD_NODE_DIR"
```

若维护安装与接入日志不一致，先按原记录续接或请管理员审计，再考虑退回。人工恢复不得改写接入或安装回执。

### V1 请求已提交

保留 Node 26、目标源码及原请求。先执行 `v1 status` 和 `v1 logs`。按真实状态走现有 `accept`、`reconcile`、`recover` 或 V1 回滚流程。恢复待接受发布时使用同一请求。数据库按现有 forward-only 规则处理，回滚须有 V1 的 schema/image 兼容证据。 [部署恢复操作](DEPLOYMENT_RELIABILITY_OPERATIONS.md)

## 8. 验收后注销并移除 Node 24

管理员须先完成第 6 节的正式接受、完整维护预检和业务读回。继续冻结可能启用旧运行时的宿主入口，重新审核第 1 节的宿主管理依赖。对有关容器的已核验本机 Docker 端点，在相应账户下用 `docker ps -a -q` 和 `docker container inspect --format '{{range .Mounts}}{{println .Source}}{{end}}' <容器ID>` 只读核对运行及停止容器的宿主挂载。如果挂载覆盖旧目录或其祖先，核对该容器实际启动配置和路径使用后才能继续。检查进程、文件描述符、映射、挂载命名空间、有效运行时环境、已审阅的宿主配置脚本和系统链接。任何未解除的引用或读取不完整都停止。以下探针只报告路径和 PID，原始配置保留在服务器。

```bash
cat > "$OPS/old-node-references.py" <<'PY'
import os
from pathlib import Path

ops = Path(os.environ["OPS"])
old = Path(os.environ["OLD_NODE_DIR"])
needle = os.fsencode(old)
hits = set()
old_exe = (old / "bin/node").stat()

def points_to_old(path):
    raw = os.readlink(path)
    target = Path(os.path.abspath(path.parent / raw))
    return target.is_relative_to(old) or target.resolve().is_relative_to(old)

for folder in (Path("/etc/alternatives"), Path("/usr/bin"), Path("/usr/local/bin"), old.parent):
    if not folder.exists():
        continue
    for entry in folder.iterdir():
        if entry.is_symlink() and points_to_old(entry):
            hits.add(str(entry))

for name in (ops / "consumer-paths").read_text().splitlines():
    if not name:
        continue
    path = Path(name)
    target = path.resolve(strict=True)
    if target.is_relative_to(old) or (target.is_file() and needle in target.read_bytes()):
        hits.add(name)

runtime_vars = (b"PATH=", b"NODE_PATH=", b"NODE_OPTIONS=", b"NVM_BIN=", b"npm_config_prefix=", b"NPM_CONFIG_PREFIX=")
for proc in Path("/proc").iterdir():
    if not proc.name.isdecimal():
        continue
    try:
        exe = (proc / "exe").stat()
        if (exe.st_dev, exe.st_ino) == (old_exe.st_dev, old_exe.st_ino):
            hits.add(f"PID {proc.name} executable inode")
    except FileNotFoundError:
        pass
    for name in ("exe", "cwd", "root"):
        try:
            if points_to_old(proc / name):
                hits.add(f"PID {proc.name} {name}")
        except FileNotFoundError:
            pass
    try:
        for fd in (proc / "fd").iterdir():
            try:
                if points_to_old(fd):
                    hits.add(f"PID {proc.name} fd/{fd.name}")
            except FileNotFoundError:
                pass
    except FileNotFoundError:
        pass
    for name in ("cmdline", "maps", "mountinfo", "environ"):
        try:
            data = (proc / name).read_bytes()
        except (FileNotFoundError, ProcessLookupError):
            continue
        if name == "environ":
            data = b"\0".join(entry for entry in data.split(b"\0") if entry.startswith(runtime_vars))
        if needle in data:
            hits.add(f"PID {proc.name} {name}")

if hits:
    raise SystemExit("Node 24 references remain:\n" + "\n".join(sorted(hits)))
print("No references to the Node 24 installation in the reviewed host scope")
PY

test -s "$OPS/deploy-state.accepted"
/usr/bin/node -e '
  const [full, deployment, maintenance, target]=process.argv.slice(1);
  for(const file of [full,deployment]){
    const r=require(file);
    if(r.targetCommit!==target||r.ready!==true||r.diagnostics.some(d=>d.blocking))process.exit(1);
  }
  if(require(maintenance).previousImage!=="moby/buildkit:v0.34.1")process.exit(1);
' "$OPS/host-after-full.json" "$OPS/host-after-deployment.json" "$OPS/maintenance-readonly.after-release.json" "$TARGET"
test -s "$OPS/consumer-paths"
read -r -p '已确认生产接受、业务读回和旧引用复核，输入 REMOVE_NODE24: ' retire_approval
test "$retire_approval" = REMOVE_NODE24
locked <<'LOCKED'
idle
check_source "$TARGET"
sha256sum --check "$OPS/deploy-state.accepted"
runtime_versions v26.13.1 "$NEW_NODE_DIR"
maintenance_state > "$OPS/maintenance.before-retire"
cmp "$OPS/maintenance.after" "$OPS/maintenance.before-retire"
test "$OLD_NODE_DIR" = /opt/nodejs/node-v24.22.1-linux-x64
test "$(realpath -e "$OLD_NODE_DIR")" = "$OLD_NODE_DIR"
test ! -L "$OLD_NODE_DIR"
test "$(stat -c '%d:%i' "$OLD_NODE_DIR")" = "$(cat "$OPS/node24.inode")"
no_mount_below "$OLD_NODE_DIR"

python3 "$OPS/old-node-references.py" | tee "$OPS/node24-references.before"
python3 "$OPS/alternatives.py" retire | tee "$OPS/node24-alternatives.retired"
python3 "$OPS/old-node-references.py" | tee "$OPS/node24-references.after"
test "$(realpath -e "$OLD_NODE_DIR")" = "$OLD_NODE_DIR"
test "$(stat -c '%d:%i' "$OLD_NODE_DIR")" = "$(cat "$OPS/node24.inode")"
no_mount_below "$OLD_NODE_DIR"
rm -rf --one-file-system --preserve-root=all -- "$OLD_NODE_DIR"
test ! -e "$OLD_NODE_DIR"
runtime_versions v26.13.1 "$NEW_NODE_DIR"
LOCKED
v1 host-check --target="$TARGET" > "$OPS/host-after-node24-removal.json"
```

保留 alternatives 变更、软件来源、两个操作 ID、新请求 ID 和最终门禁记录。该阶段结束后解除宿主维护冻结。

## 验证边界

v3.48.2 已在断网 Linux 演练中用真实 Git、Node/npm 和内核锁完成接入及重复读回。systemd 和 Rootless Docker 观测使用隔离夹具。此手册的 alternatives 操作按独立组、master/slave 和回退分别验证。真实 Ubuntu 宿主机的门禁、业务发布和 Node 24 退役由管理员独立执行。
