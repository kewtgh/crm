# Lumina CRM v3.48.1 宿主机 Node LTS 过渡

本手册供生产管理员在单独批准的维护窗口执行。固定起点为 `03a6e5839a670c8e450d6887c949e36984876eec`（v3.47.0），原目标为 `8bb68a26823ef319fb5001a9a8efc4fe06ebb6c3`（v3.48.1）。一次性 `adopt-runtime` 工具从 v3.48.2 提供。只有从原目标继承、保留同一运行时门禁、独立批准且已冻结在 `origin/main` 的后继完整 SHA 可作为替代目标。

## 根因与实施范围

- v3.47.0 的 V1 CLI、Bootstrap、Controller 和同版维护程序要求 Node `>=24.22.1 <25`。目标要求 `>=26.13.1 <27` 和 npm `>=12.2.3 <13`。CLI 与 systemd 必须解析到同一个 `/usr/bin/node`。Bootstrap 用自己的 `process.execPath` 启动目标 Controller。旧 Bootstrap 无法跨过这两个互斥门禁。在旧源码上先换主机 Node，或在主机 Node 24 上尝试正常发布目标，都会中断。
- `package-lock.json` 有 713 个非根条目，488 个声明了 Node 引擎。用 semver 比较两个固定版本，适用于 Linux 的条目均接受两者。唯一两边都拒绝的条目是仅适用于 Win32 IA32 的可选 Sharp 二进制。此结果验证的是依赖声明。应用根包的 `engine-strict`、CI 和应用 Dockerfile 均固定目标运行时。Web/Worker 镜像的 Node 不依赖宿主机。主机升级是目标 V1 自身的约束。
- 历史 `adopt` 只接受已有历史审计目录中的来源，或已处于目标 SHA 的恢复场景。v3.47.0 不在历史目录中，预期拒绝 `TRANSITION_SOURCE_NOT_AUDITED`。本次使用独立审批的 `adopt-runtime` 完成纯源码 fast-forward。它复用现有 V1 锁、接入日志及 preflight，业务发布由现有 V1 完成。
- 两版仓库中的 systemd 单元字节相同。沿用已加载、无 drop-in 的原单元。目标合约接受 Docker 29.1.3、Compose 2.40.3、Buildx 0.30.1、BuildKit `moby/buildkit:v0.34.1`。仍需验证实际 Rootless 守护进程、能力、builder owner/config 及维护程序。v3.47.0 的维护程序有自己的 Node 24 门禁，即使信任检查通过，也要用现有安装器切换到匹配 Node 26 的维护包。此操作无需替换 builder。

## 1. 审批和记录基线

1. 发布负责人先确认 `origin/main` 的发布冻结覆盖初次 V1 请求写入。现有 `start` 会重新 fetch 并把当时的 `origin/main` SHA 写入请求，入口没有固定目标参数。确认 CI/发布审批针对上述目标 SHA，并在维护窗口暂停其他 CRM 提交部署请求、直接启动部署单元、计划维护和系统软件包变更的入口，记录恢复方式。保留 Web、Worker、Rootless Docker 和数据库运行。
2. 核查系统包所有权、运行中的服务及下次启动配置。尤其核查 HunterAI 的宿主机程序、timer、cron、容器外部署入口以及 `env node` / npm 的解析。HunterAI 仅在容器内使用自身镜像 Node 的部分与此切换独立。容器化本身无法证明其宿主管理工具独立。若 HunterAI 或其他服务依赖当前系统 Node/npm，或影响无法确认，停止本方案并先安排单独批准的隔离方案。
3. 在 root 专用审批记录中保存 `/usr/bin/node`、`/usr/bin/npm` 的原始类型、链接目标、真实路径、SHA-256、文件所有者、软件包及版本。保存 root 所有的维护 launcher、`installed.json`（若存在）以及旧 bundle 的摘要和可恢复副本。记录确认两个旧可执行文件及其依赖仍可恢复。检查 `/usr/local/bin` 等路径没有遮蔽 npm，检查部署单元环境和 `deploy.env` 的 PATH 配置。凭据和运行日志保存在管理员专用位置。

```bash
OLD=03a6e5839a670c8e450d6887c949e36984876eec
TARGET=8bb68a26823ef319fb5001a9a8efc4fe06ebb6c3
CRM_SOURCE=/opt/lumina-crm/source
CRM_STATE=/var/lib/lumina-crm/deployments
CRM_BASE=/var/lib/lumina-crm

sudo -u lumina-crm -H git -C "$CRM_SOURCE" fetch origin main
sudo -u lumina-crm -H git -C "$CRM_SOURCE" rev-parse HEAD origin/main
sudo -u lumina-crm -H git -C "$CRM_SOURCE" status --porcelain=v1 --untracked-files=all
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" status
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" host-check
# 预期此命令退出 1，审核每条 blocking 诊断。
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" host-check --target="$TARGET"

systemctl show lumina-crm-deploy.service \
  -p ActiveState -p SubState -p MainPID -p ControlPID -p Job \
  -p LoadState -p NeedDaemonReload -p FragmentPath -p DropInPaths -p ExecStart
systemctl list-jobs --no-legend
dpkg-query -S /usr/bin/node /usr/bin/npm
dpkg-divert --list /usr/bin/node
dpkg-divert --list /usr/bin/npm
```

旧版完整 host-check 须通过。目标预查的 Node/npm 差异是预期阻断，其余阻断须查明并处置。部署服务须已加载且 `inactive` 或 `failed`，MainPID/ControlPID 为 0，无排队作业，无 drop-in，无待 reload，无进行中的 CRM 宿主维护。审核所有维护单元，确认安装的文件与目标源码中的单元相同。若仅需加载已匹配的单元，在锁内由管理员执行 `systemctl daemon-reload` 后复核，使用原 ExecStart。

核对 `last-success.json` 的 commit、version、requestId、currentImage、operationsImage 和接受时间，必须为已接受的 v3.47.0 固定起点。使用已验证的 CRM Rootless socket/config，以 `lumina-crm` 用户检查 `com.docker.compose.project=lumina-crm` 的 Web 和 Worker 各一个，状态 running/healthy，镜像 ID 与已接受镜像一致，版本标签对应已接受 commit。记录镜像 ID 和 `last-success.json`、`latest.json` 摘要。核对最新终态已完成且已归档，无 `request.json`，无未解决的 acceptance、recovery、early/legacy archive、source adoption、host upgrade 或 maintenance install。遇到未完成请求交由现有 V1 对应恢复路径处理，保留原请求 ID 和证据。

```bash
sudo sha256sum "$CRM_STATE/last-success.json" "$CRM_STATE/latest.json"
sudo find "$CRM_STATE" "$CRM_BASE/storage-maintenance" /var/log/lumina-crm-host-install \
  -maxdepth 1 \( -name 'early-archive-*.json' -o -name 'legacy-transition-*' \
    -o -name 'source-adoption-*.json' -o -name 'host-upgrade-active.json' \
    -o -path '/var/log/lumina-crm-host-install/*.json' \) -print
```

逐份核对终态及关联回执。维护安装日志目录若不存在，确认当前维护程序的安装形态确实从未使用该安装器。

## 2. 暂存并验签

在独立暂存目录下载，随后将验签材料和校验通过的文件送入 root 控制的维护环境。先审核 OS、架构和运行库。示例为 glibc Linux，按 `uname -m` 选择 `x64` 或 `arm64`。Node 已签名的发布清单与可信 keyring 独立保管，核对 `VALIDSIG` 主密钥指纹与官方 releaser 列表。npm registry 版本元数据的 `dist.integrity` 用作固定 SHA-512 对照，审核者可独立取得同一份元数据。

```bash
set -euo pipefail
case "$(uname -m)" in
  x86_64) archive=node-v26.13.1-linux-x64.tar.xz ;;
  aarch64) archive=node-v26.13.1-linux-arm64.tar.xz ;;
  *) exit 1 ;;
esac
base=https://nodejs.org/dist/v26.13.1
curl -fL -O "$base/$archive"
curl -fL -O "$base/SHASUMS256.txt.asc"
gpgv --status-fd 1 --keyring "$APPROVED_NODE_KEYRING" \
  --output SHASUMS256.verified SHASUMS256.txt.asc
awk -v f="$archive" '$2==f {print; n++} END {exit n!=1}' SHASUMS256.verified > node.sha256
sha256sum --check --strict node.sha256

curl -fL -o npm-12.2.3.tgz https://registry.npmjs.org/npm/-/npm-12.2.3.tgz
expected='ovmNRRe76Jvcp1E6iOePQ6H9Zr4XMOrqgfaeGNhtRvP3XSl2Lo/a9C1N5/jRlLLrsqCem/omgGdZHpZ5a6yn1Q=='
test "$(openssl dgst -sha512 -binary npm-12.2.3.tgz | openssl base64 -A)" = "$expected"
```

在 root 所有、普通用户不可写的版本目录分别解包，保留归档和校验记录。使用 `tar --no-same-owner --strip-components=1`，确保两个目标版本目录是新建的、没有符号链接替换、没有组/全局写权限。以 `lumina-crm` 实际执行两个新文件，确认动态库及路径权限满足要求。

```bash
sudo install -d -m 0755 /opt/lumina-crm/runtime
sudo mkdir -m 0755 /opt/lumina-crm/runtime/node-v26.13.1 /opt/lumina-crm/runtime/npm-12.2.3
sudo tar --no-same-owner --strip-components=1 -xJf "$archive" -C /opt/lumina-crm/runtime/node-v26.13.1
sudo tar --no-same-owner --strip-components=1 -xzf npm-12.2.3.tgz -C /opt/lumina-crm/runtime/npm-12.2.3
NEW_NODE=/opt/lumina-crm/runtime/node-v26.13.1/bin/node
NEW_NPM=/opt/lumina-crm/runtime/npm-12.2.3/bin/npm-cli.js
test "$(sudo -u lumina-crm -H "$NEW_NODE" --version)" = v26.13.1
test "$(sudo -u lumina-crm -H "$NEW_NODE" "$NEW_NPM" --version)" = 12.2.3
```

另从独立审核的目标 Git 对象导出以下资产。按原始 blob 字节打包，避免换行转换改变目标维护包摘要。管理员在 root 所有的新目录 `$REVIEWED` 中以 `umask 022` 和 `tar --no-same-owner --no-same-permissions` 解包，保持相对路径并对照每个摘要。保留阶段 1 的 launcher、receipt 和 bundle 备份后才能批准。

```bash
# 在审核过的目标仓库导出，传输 tar 前后比对摘要。
set -euo pipefail
assets="$(mktemp -d)"
while IFS= read -r file; do
  mkdir -p "$assets/$(dirname "$file")"
  git cat-file blob "$TARGET:$file" > "$assets/$file"
done <<'MAINTENANCE_ASSETS'
scripts/install-host-maintenance.mjs
deploy/libexec/host-runtime-contract.json
deploy/libexec/lumina-host-contract.mjs
deploy/libexec/lumina-host-upgrade.mjs
deploy/libexec/lumina-crm-storage-maintenance.mjs
deploy/libexec/host-compatibility-catalog.json
MAINTENANCE_ASSETS
tar -C "$assets" -cf v3481-maintenance.tar scripts deploy

# 管理员审阅 root 所有的暂存包。此命令只生成计划。
sudo "$NEW_NODE" "$REVIEWED/scripts/install-host-maintenance.mjs"
```

核对旧 launcher 摘要、目标 bundle 和批准摘要。安装器在现有三把锁内运作。

从独立审核并已通过发布门禁的 v3.48.2 Git 对象导出 `scripts/` 和 `deploy/libexec/`。核对传输摘要后，放进单独的 root 所有暂存目录 `$REPAIR`，按维护包的权限规则解包。路径及祖先目录均须由 root 所有、规范、无组或全局写权限，CRM 用户只需读取。记录 `REPAIR` 对应的完整 Git SHA。

- [Node v26.13.1 发布与校验清单](https://nodejs.org/en/blog/release/v26.13.1) · [Node 发布签名校验](https://github.com/nodejs/node#verifying-binaries) · [npm registry 固定版本元数据](https://registry.npmjs.org/npm/12.2.3)
- [维护安装器与恢复](DEPLOYMENT.md#atomic-maintenance-installation) · [合约资产清单](../deploy/libexec/lumina-host-contract.mjs)

## 3. 在三把现有锁内切换

推荐使用宿主机现有的可审计软件包切换机制。下面的 Debian/Ubuntu 命令适用于经审核、由 dpkg 管理的两个直接路径，且无现存 diversion 或 alternatives 链。确认两个原文件与原版本可读且恢复方式已经演练。其他包来源或已有路径委派要求独立审核，勿把命令套到未知系统。

锁必须已存在，为 CRM 用户所有的规范路径和普通文件，权限无组/全局写。记录文件的设备号和 inode。逐一验证 `test -f`、`test ! -L`、`readlink -f`、`stat` 后，再启动以下锁内管理员 shell。退出 73 表示有持锁者，本轮停止。

```bash
sudo /usr/bin/flock -n -x -E 73 /var/lib/lumina-crm/request-admission.lock \
  /usr/bin/flock -n -x -E 73 /var/lib/lumina-crm/deploy.lock \
  /usr/bin/flock -n -x -E 73 /var/lib/lumina-crm/maintenance.lock \
  /bin/bash --noprofile --norc
```

在锁内设置 `REVIEWED` 和 `INSTALL_APPROVAL` 为管理员批准的根目录及摘要。使用审核包中的 `hostLocksHeld` 核对三个内核 FLOCK（同一进程祖先链、inode 未变），重做第 1 节的状态、镜像和 Git 检查。host-check 的锁可用性检查须在锁外运行。更改之前以目标 SHA、原 commit、原路径解析和旧 launcher/receipt 摘要作为批准记录。

```bash
set -euo pipefail
CRM_SOURCE=/opt/lumina-crm/source
CRM_STATE=/var/lib/lumina-crm/deployments
OLD=03a6e5839a670c8e450d6887c949e36984876eec
TARGET=8bb68a26823ef319fb5001a9a8efc4fe06ebb6c3
NEW_NODE=/opt/lumina-crm/runtime/node-v26.13.1/bin/node
NEW_NPM=/opt/lumina-crm/runtime/npm-12.2.3/bin/npm-cli.js
: "${REVIEWED:?Set the approved root-owned staging directory}"
: "${INSTALL_APPROVAL:?Set the reviewed installer approval digest}"

"$NEW_NODE" --input-type=module -e '
  const m = await import(process.argv[1] + "/deploy/libexec/lumina-host-upgrade.mjs");
  if (!m.hostLocksHeld(process.argv.slice(2))) process.exit(1);
' "$REVIEWED" /var/lib/lumina-crm/request-admission.lock \
  /var/lib/lumina-crm/deploy.lock /var/lib/lumina-crm/maintenance.lock

crm_git() { sudo -u lumina-crm -H git -C "$CRM_SOURCE" "$@"; }
test "$(crm_git branch --show-current)" = main
case "$(crm_git remote get-url origin)" in
  git@github.com:kewtgh/crm.git|https://github.com/kewtgh/crm.git) ;;
  *) exit 1 ;;
esac
test "$(crm_git rev-parse HEAD)" = "$OLD"
test "$(crm_git rev-parse origin/main)" = "$TARGET"
crm_git merge-base --is-ancestor "$OLD" "$TARGET"
source_status="$(crm_git status --porcelain=v1 --untracked-files=all)"
test -z "$source_status"
test ! -e "$CRM_STATE/request.json"
test ! -L "$CRM_STATE/request.json"
test "$(systemctl show lumina-crm-deploy.service -p MainPID --value)" = 0
test "$(systemctl show lumina-crm-deploy.service -p ControlPID --value)" = 0
case "$(systemctl show lumina-crm-deploy.service -p ActiveState --value)" in
  inactive|failed) ;;
  *) exit 1 ;;
esac
/usr/bin/node -e '
  const fs = require("node:fs"), [state, old] = process.argv.slice(1);
  const accepted = JSON.parse(fs.readFileSync(state + "/last-success.json"));
  const latest = JSON.parse(fs.readFileSync(state + "/latest.json"));
  if (accepted.commit !== old || accepted.version !== "3.47.0" ||
      !accepted.requestId || !accepted.currentImage || !accepted.operationsImage ||
      !Number.isFinite(Date.parse(accepted.acceptedAt)) ||
      latest.finalizationComplete !== true || latest.requestArchived !== true ||
      !["SUCCESS", "RECOVERED", "ROLLBACK_OK", "FAILED", "FAILED_ROLLED_BACK"].includes(latest.result)) process.exit(1);
' "$CRM_STATE" "$OLD"
test "$(/usr/bin/node --version)" = v24.22.1
test "$(/usr/bin/node /usr/bin/npm --version)" = 12.2.1
node_diversion="$(dpkg-divert --list /usr/bin/node)"
npm_diversion="$(dpkg-divert --list /usr/bin/npm)"
test -z "$node_diversion"
test -z "$npm_diversion"
for backup in /usr/bin/node.lumina-v3481-backup /usr/bin/npm.lumina-v3481-backup; do
  test ! -e "$backup"
  test ! -L "$backup"
done

# 保存包管理器原文件，启用经批准的新版本。保留旧 checkout，继续冻结部署。
dpkg-divert --local --rename --divert /usr/bin/node.lumina-v3481-backup --add /usr/bin/node
ln -s -- "$NEW_NODE" /usr/bin/node
dpkg-divert --local --rename --divert /usr/bin/npm.lumina-v3481-backup --add /usr/bin/npm
ln -s -- "$NEW_NPM" /usr/bin/npm
test "$(sudo -u lumina-crm -H /usr/bin/node --version)" = v26.13.1
test "$(sudo -u lumina-crm -H /usr/bin/node /usr/bin/npm --version)" = 12.2.3
test "$(sudo -u lumina-crm -H /usr/bin/npm --version)" = 12.2.3

# 启用目标 SHA 的 root 所有维护包。
/usr/bin/node "$REVIEWED/scripts/install-host-maintenance.mjs" --approve="$INSTALL_APPROVAL"
systemctl show lumina-crm-deploy.service -p ExecStart -p NeedDaemonReload -p DropInPaths
```

确认维护安装回执完整、加载单元仍使用同一个 `/usr/bin/node`、服务仍静止、`last-success.json` 和 `latest.json` 摘要及 Web/Worker 镜像与第 1 节相同、无请求产生，再退出锁内 shell。保持部署入口冻结，直至源码接入和真实门禁通过。包管理记录注明 diversion 的目标路径和补丁维护责任。系统软件包更新不会自动替换这两个固定运行时链接。

[dpkg-divert 手册](https://manpages.debian.org/trixie/dpkg/dpkg-divert.1.en.html)

## 4. 审批接入源码

`adopt-runtime` 由 CRM 用户运行。计划和执行都持有 admission、deploy、maintenance 三把内核锁。工具核对目标的完整 host preflight、准确的 Node/npm 版本和实际安装的维护包，然后检查已接受版本、当前 Web/Worker 摘要与健康状态、归档、固定 Git 来源、目标及 systemd 作业。计划输出绑定目标 SHA、工具和合约摘要、维护 bundle 及业务基线。审批后才允许快进。

```bash
# 审核远端冻结，随后由暂存工具生成只读计划。
sudo -u lumina-crm -H git -C "$CRM_SOURCE" ls-remote --exit-code origin refs/heads/main
sudo -u lumina-crm -H /usr/bin/node "$REPAIR/scripts/deploy-legacy-transition.mjs" \
  adopt-runtime --target="$TARGET"
# 在审批记录中保存批准摘要和 UUID 后执行。
sudo -u lumina-crm -H /usr/bin/node "$REPAIR/scripts/deploy-legacy-transition.mjs" \
  adopt-runtime --target="$TARGET" --approve="$ADOPTION_APPROVAL" --operation="$OPERATION"
```

接入成功须收到 `COMPLETE`、`applicationDeploymentStarted: false` 和 `requestCreated: false`，读回准确的 Git HEAD 和干净工作树，并保留 `source-adoption-<UUID>.json`。执行前如遇锁忙退出 73、状态不一致或缺少可核验证据，停止。该工具不会启动 service、安装宿主机软件或运行任何迁移。

## 5. 真实门禁与正式发布

从当前目标 checkout 以 CRM 用户运行下列命令。两种 scope 均须 `ready: true`，阻断行须为零。完整检查包含维护包检查。确认实际 Docker 和插件仍为所列版本，BuildKit 仍为现有 v0.34.1，且 Rootless daemon 确为 CRM 的。重新核对当前已接受指针、干净工作树、无请求、无作业，确认远程发布冻结仍有效且 `origin/main` 等于目标。只允许管理员执行一次正常发布。

```bash
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" host-check --target="$TARGET"
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" host-check --scope=deployment --target="$TARGET"
sudo -u lumina-crm -H git -C "$CRM_SOURCE" ls-remote --exit-code origin refs/heads/main
# 审核确认后才创建新的正常 V1 请求。
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" start
sudo -u lumina-crm -H /usr/bin/node "$CRM_SOURCE/scripts/deploy-production.mjs" status
```

核对新请求、Bootstrap、Controller 和已归档终态同一请求，目标 SHA 精确匹配。验证 `last-success.json` 已被 V1 更新为所批准目标的版本和 SHA，`request.json` 已归档，Web/Worker 镜像 revision 与健康读回一致。审核 V1 自己记录的数据库迁移、健康/边缘探测及正式接受，再做管理员批准的业务读回并恢复入口。发生 pending acceptance 时沿用该请求和 V1 acceptance 流程。

## 停止与恢复

- **提交正常 V1 请求前。** 维持外部冻结，保全文件类型、摘要、Git HEAD 和两个操作 ID。维护安装有 intent 时，使用原批准摘要和原 `--resume` ID；源码接入有 intent 时，使用原工具、原批准摘要和原 `--operation` ID 重执行第 4 节批准命令。已应用的快进只读回并补记回执。若身份或基线变化，保留日志并停止，未完成接入会阻止 V1。
- **第 4 节尚未写入接入 intent，或接入已完成但尚未入队时退回。** 经管理员批准，重新拿齐三把锁，核对无请求及业务状态未变，恢复旧维护 launcher 和对应 receipt，保留安装日志和两个 bundle。只移除与批准目标完全匹配的链接，之后用原参数 `dpkg-divert --local --rename --divert BACKUP --remove ORIGINAL` 恢复原文件。只有 HEAD 正是已批准的目标且工作树干净时，才以 CRM 用户运行 `git -C "$CRM_SOURCE" reset --keep "$OLD"`。重新校验 v3.47.0 旧合约、单元和业务运行。
- **提交 V1 请求后。** 保留目标控制器和运行时，走与实际状态匹配的 V1 status/logs、accept、reconcile 或 recover。迁移开始后，数据库保持 forward-only。只有 V1 的 schema/image 兼容性证明允许应用回滚时才走现有 rollback。运行时退回不能证明业务回滚，也不能授权撤销数据库迁移或改写 `last-success.json`。

## v3.48.1 原始运行时演练

2026-11-30 使用无网络的 Debian 12 Linux/amd64 一次性容器、真实 Git 固定提交及虚构已接受记录。私有执行日志保留在 Git 忽略的 `work/v3481-node-lts-transition/`。

| 检查 | 结果 |
| --- | --- |
| Node 24.22.1 / 26.13.1 Linux x64 | PASS。两个发布清单签名及压缩包 SHA-256 通过 |
| npm 12.2.1 / 12.2.3 | PASS。两个 registry 归档的 SHA-512 和实际执行版本通过 |
| 现有 Host 控制平面与兼容性契约 | PASS。45 项通过，0 项跳过 |
| Git、三个内核 flock、运行时混用 | PASS。固定 SHA fast-forward 读回，竞争进程收到退出码 73，源码先切、CLI-only、npm 未切及旧维护入口均按预期阻断。历史 Adoption 拒绝实际 v3.47.0 SHA |
| 维护安装与回退 | PASS。实际安装器产生可信回执，恢复旧源码、旧 Node/npm、原 launcher 和 receipt，虚构已接受记录摘要不变，无请求文件 |
| 目标 Host Preflight | PASS（运行时层）。真实 CLI 读回 Node/npm、`/usr/bin/node` 身份及维护包信任。合成快照中四个 Docker 工具版本均通过。实际 Ubuntu systemd、CRM Rootless Docker、builder 和生产完整门禁未执行 |
| 公开仓库隐私检查 | PASS。14 项通过，0 项跳过 |
| 生产发布及业务读回 | NOT_RUN。等待管理员执行第 5 节并保留验收凭据 |

## v3.48.2 源码接入验证

断网 Linux 演练使用真实 Git 固定提交、Node/npm、CRM 用户与三把内核锁，systemd 和 Rootless Docker 观测使用合成夹具。实际 `adopt-runtime` 拒绝不受信任的暂存目录、摘要不符的维护包、竞争锁及排队中的部署。用原始 Git 对象字节安装目标维护包后，批准的快进和重复执行均成功，接入回执、已接受发布和原请求归档读回一致。目标完整预检在该夹具通过。

同一候选通过完整原始契约测试和 Docker 发布验证。部署测试 221 项通过，PostgreSQL 专项测试因未配置 `DEPLOYMENT_TEST_DATABASE_URL` 按原条件跳过。真实宿主机门禁和业务发布等待管理员执行。
