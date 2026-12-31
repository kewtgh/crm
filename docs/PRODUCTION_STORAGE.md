# v3.59.4 生产存储治理

## 首次操作

以下命令仅供获得授权的管理员在生产机执行。先对照 [Bash 发布手册](PRODUCTION_BASH_RELEASE.md) 核实接受与回退回执、服务和锁。旧入口尚无 cleanup-status。正常发布使用原命令，旧入口快进后会加载目标库，在构建前清理。需要固定版本时使用已批准的完整 SHA。若连 fetch 所需空间也不足，先执行已安装版本的 cleanup，复查容量。旧版本可能无法回收自身 Digest 镜像，仍不足时停止并安排管理员扩容。不要绕过锁直接替换脚本。

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh status
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh
```

已安装本版后可独立审计或维护。普通重复 update 在已接受时仍直接返回。只读预览展示 Docker 分类、镜像 ID、保护原因、设备余量及缓存估算。备份集合和保护状态另用现有 backup-status 核实，要求当前源码已接受。

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh cleanup-status
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh backup-status
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh cleanup
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh cleanup-status
```

## 判定与保护

入口持有 request-admission、deploy、maintenance 锁，核对专属 Rootless socket、数据根、builder 标记、配置摘要、驱动和 endpoint。恢复文件、未完成请求及未归档的最新结果阻断。先按设备号合并 Docker、源码、状态、日志、备份挂载。Docker 设备至少留 20 GiB，其余独立设备各 1 GiB，每设备至少 10000 个可用 inode。预检不足进入 PRESSURE。清理后仍不足为 CRITICAL，禁止新构建。新入口在 fetch 前另要求源码设备 64 MiB、1024 inode。备份仍独立准入。阈值是初始策略，需按实际峰值复核。

管理员可在 root 持有的 deploy.env 设置 LUMINA_BUILD_FREE_GIB（10–256，默认 20）及 LUMINA_ARTIFACT_HOURS（24–720，默认 48）。使用十进制整数。格式错误阻止构建。

- 已接受组要求部署成功记录与归档请求相符、两个完整 SHA 标签、精确 ID、managed、repository、revision 和类型相符。应用兼容旧版缺省类型。允许同仓库规范 SHA-256 Digest，包括 docker.io/library 前缀。内容摘要与 Image ID 分别核对。附加标签、跨库 Digest、运行和停止容器、当前、回退及目标均受保护。普通保留最近三对，压力下两对。按精确 ID 非强制删除并回读库存。双镜像删除不具备原子性，残组保留待核实。
- 每次成功导入写入部署目录 artifact-HEX.json，记录请求、用途、镜像和时间。接受历史优先。无标签资源必须无其他 Digest。缺失导入记录、遗留标签或未知用途均保留。未接受镜像到期还须重新通过身份和引用检查。没有有效 CRM 标签的镜像不能靠人工文件解除保护。
- 人工复核需先查全量标签、容器、历史回执、维护及恢复依赖。确认无依赖后，管理员可为未纳入接受组且缺少导入记录的单个 ID 创建部署目录 retire-HEX.json，HEX 为完整 ID 去掉 sha256 前缀。文件归专属账号，权限 0600。字段 id 为带前缀完整 ID，owner 为 kewtgh/crm，purpose 为 retire，noRecovery 为布尔 true，commit 为完整 SHA，kind 为 application 或 operations，ref 为原完整标签，imported 为可核实的导入 Unix 秒。不确定时间时使用复核当下时间重新等待完整保留期。先预览，再清理。删除批准文件可取消尚未执行的批准。不得伪造接受历史。
- 常规日志保留至少 20 份，只有已归档成功且超过 30 天的普通日志可删除。禁止清理业务卷、备份、WAL、密钥、对象和 builder 卷。不得把系统 Docker 或其他项目空间纳入治理。

## 缓存与结果

专属 lumina-crm-buildkit 的守护进程 GC 配置保持原值，避免破坏归属摘要。CLI 正常目标 8 GB，压力目标 3 GB，保留 2 GB。先过滤 24 小时及下载缓存挂载，超标再取消年龄限制。仅压力下仍超标才允许包含内部、frontend 和缓存挂载。每次 prune 限 600 秒。失败或超时后重新 inspect 并尝试读取 du，阻止本次构建。管理员必须先确认没有继续运行的回收或构建。未知参数或不支持 JSON 的 Buildx 应先核实宿主工具兼容性。

COMPLETED 表示达到目标或无可回收记录。PARTIAL 表示仍超标且存在可回收记录，手动返回 2，预构建仅在空间达标时放行。BLOCKED 表示保护或容量门禁阻断。FAILED 表示命令或核实失败。发布后异常保留接受状态。预览 PREVIEW 不承诺可释放字节。du 记录大小为估算，可能包含共享层和舍入。分别核对 prune 输出、镜像库存和 df，禁止相加。自动发布结果写入该次部署日志。

## v3.68.4 清理回执与排查

获授权的管理员先运行 `production.sh status`。顶层保留待处理请求或最近一次发布接受记录，`lastCleanup` 单独显示最近清理摘要。核对 `phase`、`deploymentId`、`commit`、`target` 和时间。预构建时 commit 指已接受的版本，target 指候选。完整 `deployments/last-cleanup.json` 在同一组锁下原子替换。后续手动执行也会更新它，请先保留相关回执和发布日志。只读预览、锁冲突及入口前置拒绝不覆盖回执，旧版本也可能没有回执。若写入失败、回执损坏或与当次部署不符，依据对应日志核查，切勿推定清理成功。

| 现象 | 核查及操作 |
|---|---|
| BLOCKED，退出 1 | 先核查 pending、终态归档及恢复保护。保留全部请求和恢复文件。 |
| FAILED，退出 1 | 核对 stage、reason、commandExitCode。检查指定 Buildx 的命令和 du 格式、Docker 库存及引用。空闲后再做只读预览。 |
| PRUNE_TIMEOUT，命令返回 124 或 137 | 不自动重试。保留命令前后的 du、inspect 及日志，由管理员确认服务端 GC、构建和租约均已停止。 |
| PARTIAL | 仍有估计可回收记录且超出目标。手动及发布后返回 2。核查共享缓存和租约，预构建只有再次实测容量合格才可继续。 |
| CRITICAL，退出 3 | 清理后任一受检设备容量或 inode 仍不足。先恢复容量，再次执行准入检查。 |

`devices` 记录设备级实测值，`cache` 与 `prune` 记录估算和各次命令结果。`images` 按 ID 分类，`removals` 区分删除及复查的退出码。部分删除时只有已核实移除的 ID 标为 REMOVED，复查失败标为 UNKNOWN。不要强删剩余镜像。后置清理异常不会撤销已接受发布。`buildAdmitted` 仅适用于本次测量，每次发布仍重新核查。日志、回执及原始库存仅限本机获授权维护使用。

## 可选每日维护

先检查现有两个兼容服务的反向依赖和本地定时任务，避免重复安排。管理员审核安装文件后执行。定时任务按主机时间 03:30 起随机延迟最多 15 分钟，锁冲突或 pending 返回 73 安全跳过。

```bash
systemctl list-timers --all
systemctl list-dependencies --reverse lumina-crm-storage-cleanup.service lumina-crm-build-cache-cleanup.service
sudo install -m 0644 /opt/lumina-crm/source/deploy/systemd/lumina-crm-release-cleanup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lumina-crm-release-cleanup.timer
systemctl status lumina-crm-release-cleanup.timer lumina-crm-release-cleanup.service
sudo journalctl -u lumina-crm-release-cleanup.service -n 100 --no-pager
sudo grep -E 'CRM cleanup|Total:' /var/log/lumina-crm/deployments/*.log | tail -80
```


## 本地证据与待核实项

隔离实验使用无外网、无宿主挂载的 Docker 29.9.3，存储驱动 io.containerd.snapshotter.v1，Buildx 0.39.0。运行 tests/production-storage-containerd.sh 时仅使用一次性 DinD 内置 BuildKit 0.34.2，映射测试 builder 名称并替换宿主路径和容量门槛。合成镜像单标签且自带 Digest。首次执行移除一对历史镜像和一个过期未接受镜像，重跑零删除。保留共享、停止容器引用、无证明的无标签资源和当前及回退版本。真实低空间分支使用临时卷与合成 Compose 元数据，回收一组后仍低于 20 GiB，返回 3 阻断新构建。

同一 1 MB 实验目标下，24 小时过滤回收 0 B，取消年龄限制后 CLI 报告回收 14.69 MB，缓存总量仍为 14.69 MB。隔离 tmpfs 可用字节从 3059707904 增至 3074408448。此结果只证明过滤和剩余量核对的重要性。生产实际超时、守护进程 GC 行为、8/3 GB 目标可达性和 13 个未知镜像的归属仍需现场核实。不得从管理员估算推断实际释放量。

本地原始记录位于忽略目录 work/storage3594/，包括 real2.log、age.log、pressure.log、bash.log。Bash 夹具验证锁、候选保护、跨库摘要、未达标、超时、发布顺序和中断恢复。未在生产执行快进、定时器或系统级回收。管理员首次运行前核实新版和旧版入口的差异及部署锁，运行后核对部署日志、专属 builder 和独立备份状态。
