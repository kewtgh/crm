# AI Platform Foundation v3.51.0 验证记录

候选基于 `29dac5938c5cc4cfcda6fd640e1934bcfd9b4125`，包含迁移 `202612100151_ai_platform`。Chromium 报告的候选源指纹为 `6d9fccdb21a19f6d1834d8270d5997cbbb48cda8f391c84ca97d24f8ee5a974e`，本机生产构建指纹为 `dc0b0bf165c64a3a1995f8247302f49e1cc33caaccb4d195ca58421fa5107695`。Node 为 `26.13.1`，npm 为 `12.2.3`，隔离 PostgreSQL 为 `18.7`。

| 门禁 | 已观察结果 |
| --- | --- |
| 生产构建与版本 metadata | `npm run build` 和 `npm run release:check` 通过。 |
| 完整本地合同 | `npm run test:contracts:raw` 主组 430 通过，验证码组 9 通过，0 失败，0 跳过。主组含四种 Provider 协议的适配测试。 |
| 公开仓库隐私 | 暂存后的 `npm run test:public-privacy` 14 项通过。 |
| PostgreSQL、HTTP 与 Worker | 全新隔离数据库应用 156 条迁移。兼容适配器通过本地合成 HTTPS 调用。验证了租户隔离、私密输入拒绝、未知费用占用、预算及并发拒绝、管理员核对费用、过期草稿擦除和过期预留转为待核对。 |
| 人工审核到正式写入 | 任务及日程重复提交取得同一记录。日程读回两条不同类型关联。联系人摘要只出境既定枚举且来源变化后失效。邮件草稿审核后数据库中无同名通信线程。 |
| Chromium 1248 | Headless Shell `156.0.8078.4` 通过定向 `ai-platform` 阶段的 2 个页面检查，3 个测试身份均清理。覆盖桌面 AI 管理页、390px 移动端翻译与审核、键盘打开及英文切换。 |
| 生产候选 Docker | 本机 `desktop-linux` 的 `npm run release:verify` 退出码为 0。生产 Dockerfile 的 `verification` 目标依序完成构建、TypeScript、Lint、430 条主合同、9 条验证码合同和部署合同。部署合同 227 通过，1 条已存在的 PostgreSQL schema/rollback 合同因 `DEPLOYMENT_TEST_DATABASE_URL` 未配置而跳过。 |

Docker 验证镜像 manifest 为 `sha256:a188504fa2c38dc5434db2eecff116b2ec55c8ede20f3f39e86068dd9202ba2c`，manifest list 为 `sha256:1cad8baf35a329a47dca2a59ec51be6a27b56b951788748f053083ebad4c17ba`。首次依赖下载因连接重置中断，按锁文件完整性字段补入公开 npm 下载缓存后重跑通过。

运行证据保留在忽略目录 `work/ai-platform/` 与 `work/browser-qa-chromium-1248/phases/ai-platform/`，包含完整测试输出及浏览器运行证据。测试只使用虚构素材及合成 Provider。OpenAI、Anthropic 和 Gemini 分别通过协议合同测试，实际账号连通性和账单费用留待授权验证。

本候选交付 Phase 1。销售深化、学生生命周期、经营运营分析、长作业和 Copilot 仍按 [业务参与矩阵](AI_INTEGRATION_MATRIX.md) 推进。
