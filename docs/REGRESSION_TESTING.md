# 回归测试

从[注册表](../tests/suites/registry.mjs)和[执行器](../scripts/run-verification.mjs)开始。`npm run --silent verify:inventory` 输出运行入口、领域、环境、依赖、隔离、超时、发布属性、基线、Node 参数、数据库命令、浏览器阶段和文件引用。`inventory.json` 中的引用表示静态调用或支持关系。真正执行须核对分支、报告和日志。

| 级别 | 命令 | 判定 |
| --- | --- | --- |
| L1 | `npm run verify:fast` | 三份锁文件 moderate 审计、版本、工具链、注册完整性、负向合同、公开隐私、类型和 lint |
| L2 | `npm run verify:domain -- strategy` | 完整应用契约加命名领域或套件。例如 `spec`、`operations`、`revenue`、`cost`、`privacy`、`education`、`ui` 或 `test:cohorts:postgres` |
| L3 | `npm run verify:integration` | Git 迁移字节与独立数据库贯穿链 |
| L4 | `npm run verify:release` 或 `npm run release:gate` | L1、主机构建及两组 Node 合同、部署、Docker verification、L3、隔离数据库、历史 smoke、真实设备及完整浏览器 |

`npm run verify:affected -- --dry-run` 只输出计划。其余验证命令也可加 `--dry-run`。预览不产生验收回执。`verify:affected` 读取相对 HEAD 的暂存、未暂存与未忽略的新文件，差异基点可设为已获取的完整 `VERIFY_BASE_SHA`。空差异仍跑快速和应用契约。高风险、共享基础层、迁移、工具链和未知路径保守扩大到发布套件。多条规则取并集并按依赖去重。[规则](../tests/suites/selection.mjs)保留每个命中的原因。只有显式 L4 才能给出本地完整候选结论。

## 运行环境

1. 使用无私有配置的干净本地副本。新建副本时设置 `git -c core.autocrlf=false clone ...`，保留已发布 SQL 的混合历史行尾。先核对 `git status`，执行 `npm ci --no-audit --no-fund`。不得在开发库执行专项。开发 Docker 预置 `postgres:18.7-trixie`，只用本地引擎。历史主机测试另需 CI 指定的三个 Git 对象、`LUMINA_LEGACY_BOOTSTRAP_NODE_PATH` 指向 Node 24.22.1、经过核验的 Compose 2.40.3。
2. 运行时以 `.nvmrc`、锁文件及工作流为准。邮件 Worker、规划工程各自 `npm ci`。规划工程在自身目录执行 `npm run prisma:emit`、检查生成差异、类型、合同及 `npm run test:postgres`。普通 CI 另有 Linux Bash、PTY、Compose 数据库及独立公开隐私检查。
3. 每个 PostgreSQL 专项自建容器。共享启动器[合成环境](../scripts/lib/synthetic-stack.mjs)只复用启动方法，生成独立凭证、随机回环端口、对象目录和新容器。正常退出按容器 ID 清理。异常中断先核查运行标签、进程和工作目录。不得共用可变夹具、删除旧证据或全局清理。`test:db:*:raw` 依赖调用方已隔离的测试库，不能对普通开发配置运行。Windows 专项需要 PowerShell。
4. 每步按注册预算执行，保留原子脚本更短的总时限和空闲时限。外层每 15 秒报告心跳。串行执行依赖同一构建或固定历史输出的组。遇到失败立即停止，保留剩余项 NOT_RUN。先排查退出码、断言和原始日志，修复后另起运行。改动输入后重新验证受影响项。

## 贯穿与历史

- `journey` 设置 `PHASE10_CASE=journey`，在研究专项中执行多依据、需求、战略、定义版本、修订报价的原合同、正式服务绑定、履约和 Revenue、运营后继、Task、实际量、成本、更正、佣金、贡献和用途撤回。`research` 清除该标志，执行常规研究和导入的改进、规划、设计、运营以及真实 Worker。
- `economics` 执行双主体和已确认分配，`privacy` 以独立实例设置 `PHASE10_CASE=privacy`，覆盖冲回、最小字段、员工审批、撤权、擦除和财务留存。`cost` 与 `revenue` 独立运行。后者含八个子脚本，包含正式佣金。合成日期按工作区业务日平移，另测跨年、闰日和月末。
- 保留 `test:phase9:integrated` 的 172、175 项历史快照、镜像和私有 manifest 前提。按 [Phase 9 报告](PHASE_9_INTEGRATED_ACCEPTANCE.md) 准备。当前库的贯穿回归不能充当原恢复演练。历史或专用环境入口保留原适用版本。
- `test:raw` 先生产构建，再运行 63 + 1 个文件。`test:contracts:raw` 运行 77 + 8 + 1。两者保留原进程边界、顺序、tsx、隔离和并发选项。`test:deploy:raw` 在镜像运行 11 个文件，`test:deploy` 在主机追加 Git 与 Compose。组合计数可能包含重复断言。`release:verify` 保持生产 Dockerfile 真实 verification 目标。

## Chromium

Windows 复用同版本缓存。Linux 在干净环境通过 `node node_modules/playwright-core/cli.js install --with-deps chromium --only-shell` 安装，运行 `node scripts/verify-chromium-runtime.mjs` 核验确切版本与交互。可指定 `PLAYWRIGHT_BROWSERS_PATH` 或版本目录下的 `PLAYWRIGHT_CHROMIUM_1260_PATH`。不接受任意系统浏览器。

使用 `npm run qa:chromium-1260`。历史阶段需要已启动的隔离生产构建和对应连接，L4 自动准备。`QA_PHASE=management` 和 `QA_PHASE=finance-setup` 分别自建后端和隔离数据库，使用同一份本地 dist。`npm run verify:domain -- finance-setup` 包括完整应用契约、生产构建、首次配置浏览器流程、收入配置与渠道分页数据库专项、经济性、成本和收入回归。浏览器流程从 v3.68.3 的 191 项旧账本向前迁移并检查不兼容回退拒绝。`QA_PHASE=ui-system` 为共享组件夹具。单名为 Targeted，逗号列表为 Selected，均无完整通过资格。无过滤为 Full。分次执行必须显式指定统一 `QA_RUN_ID`，使用相同源码、构建、工具链、迁移、地址和隔离环境。取消过滤后以同一 ID 设置 `QA_MERGE_ONLY=1` 复核。各阶段目录只创建一次，失败后用新 ID。超过 24 小时不得合并。详细检查见 [UI 标准](UI_ACCEPTANCE_STANDARD.md)。

## 主体控制专项

`npm run verify:domain -- controls` 复用经济性隔离库，指定 `PHASE10_CASE=controls`。L3 和 L4 也纳入该入口。用 ADMIN 与 SUPER_ADMIN 依次完成主体和共同授权、履约、复核与过账、成本和佣金归属及 MANAGEMENT_1。第二主体使用默认三人模式。检查切换、重新评估、两连接锁等待、撤权及已过账记录不变。

`finance-setup` 浏览器阶段在两个独立 MFA 会话中验证新模式、职责、政策预演与决定、复核前后及明确过账，随后增加第三位独立过账人。合成商业资料、绑定、履约和候选提交由数据库命令准备。浏览器动作与数据库准备应分开报告。

v3.68.4 起该阶段从 191 项历史迁移安装并升级。用真实管理员操作修改草稿、撤回、退回、重提、独立批准、纠正期间、审议生效后修订及交接职责。核对 1920×946、1440、1280、768、390 像素的主体与内容边界、桌面控件对齐、空列表、翻页及筛选，分别保留截图和几何记录。界面仍需人工复核。运行 `npm run verify:domain -- configuration-db controls` 验证期间使用保护、主体修订和两种过账控制。

## 回执和扩展

- 私有 `work/verification/<id>/attestation.json` 关联步骤状态、原始日志 SHA-256、源码指纹、Git、实际构建、迁移清单、浏览器和镜像。`npm run verify:receipt -- work/verification/<id>` 在同一输入下重算范围并验收。浏览器原始目录为 `work/browser-qa-chromium-1260/runs/<id>/`。摘要检测意外混用或损坏，不能证明出具人身份。局部成功、完整本地验证、远端 CI 和生产接受分别记录。条件跳过保留原始数量和原因。
- 新测试在 `tests/suites` 注册并补充环境、领域、证据和选择规则。新节点批次应另加组，不得通过改写保留批次移除断言。新数据库脚本说明夹具、清理和历史依赖。新浏览器阶段在 `browser.mjs` 指定范围和实际结果，增加缺失和否定测试。更新覆盖盘点并运行注册、应用合同和真实边界验证。
