# Lumina CRM AI Integration

设计基线为本地 `v3.50.1`（`29dac593`）。版本线以通过验收的候选为准，产品路线见 [AI 业务参与矩阵](AI_INTEGRATION_MATRIX.md)。

## 现有合同

| 入口 | 源码核对及沿用边界 |
| --- | --- |
| 建议中心 | `/ai`、`AssistanceWorkspaceHeader` 和 `SuggestionsWorkspace` 调用 `/api/ai-suggestions`。`lib/v200-repository.ts` 通过 `generate_rule_suggestions` 生成合同到期建议，通过 `decide_ai_suggestion` 审核并可建任务。迁移 040 定义 `ai_suggestion_runs`、`ai_suggestions` 和 `ai_suggestion_decisions`。保留规则版本、回执和历史。该建议模型绑定具体主体，和提供多条待办、日程或邮件的人工草稿用途不同。 |
| 权限 | `lib/capabilities.ts`、`lib/auth.ts`、`lib/api.ts` 和 `lib/db/context.ts` 从当前会话建立工作区身份，PostgreSQL 业务读取受 RLS 约束。后台沿用管理员与 AAL2。现有 SQL 角色和账户有效期仍参与执行及访问检查。 |
| 日程、任务、邮件 | 复用 `CalendarEditor`、`/api/calendar` 和 `appointment_relations`，各类关联在正式日程写入时校验。任务保持各自负责人、截止和回执。邮件草稿进入原有编辑及通信命令，继续检查目的、同意与送达状态。见 [业务关系基数](BUSINESS_RELATION_CARDINALITY.md)。 |
| 学生及经营事实 | Student、Enrollment、Application、Milestone、Matriculation、Transfer、Student Success 与 Progression 继续分别管理。经营分析采用 [Management Intelligence](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md) 的权限过滤指标、期间、币别和可用状态。 |
| Worker 和隐私 | `process-worker-cycle.mjs` 通过有界处理器和心跳执行现有生成作业。`process-generated-jobs.mjs` 以验证后的隐私请求和具体作业租约读出主体数据。学生、联系人及金融保留依照 [Student Success](STUDENT_SUCCESS_ARCHITECTURE.md)、[招生](ADMISSIONS_ARCHITECTURE.md) 和各业务合同。 |
| 部署 | Web、Worker 各自读取运行时 Secrets。生产 Compose 固定业务容器代理环境，PostgreSQL 继续留在内部网络。AI 开关缺失时，部署、健康、备份、确定性提醒和邮件 Worker 维持原有行为。见 [Bash 生产发布](PRODUCTION_BASH_RELEASE.md)。 |

## 调用链与事实归属

```mermaid
flowchart LR
  UI[CRM 业务页面] --> CAP[Capability 输入和来源定义]
  CAP --> CTX[权限过滤的上下文]
  CTX --> G[AI Gateway 与 Route]
  G --> P[审核过的 Provider]
  P --> V[输出及证据校验]
  V --> R[个人草稿与审核]
  R --> E[现有业务编辑器及命令]
  G --> U[预算、尝试和费用台账]
```

- Capability 拥有输入/输出合同和数据分类，稳定 Route Key 选择 Prompt 版本、模型、参数、费用与审核策略。Prompt 的系统安全约束由代码持有。管理者可发布可追溯的业务指导版本。
- Phase 1 使用个人主动发起的短时、有界调用。请求有唯一键和明确运行状态，供应商和模型有独立注册。长时批量或跨记录分析上线前，实现最小权限的 PostgreSQL 作业、租约、取消及中断恢复，隔离单笔任务失败与 Worker 健康。
- 运行记录保存 Route/Prompt 版本及已使用的 Provider/Model。每次派发前重查账户、工作区、主体和策略。已提交请求保留其选定版本。策略撤销或版本失效时结束未派发的工作。已发出的请求无法撤回。
- 输出通过结构校验。模型引用受限于服务端传入的证据键。关联对象由现有授权选择器解析，业务日期、枚举及权限由业务编辑器和写命令核实。人可以接受、修改或拒绝。建议或接受草稿本身不改变学生进度、商机阶段、合同和财务事实，也不触发邮件发送。

## 权限及出境政策

| 边界 | 强制要求 |
| --- | --- |
| 管理、Usage 和审计 | 管理与查看能力分开。配置 Provider 凭据、Prompt、Route 及预算需要管理员与 AAL2。操作记录包括对象、动作、版本、操作者和时间。密钥、原始上下文和模型原文不出现在管理 Activity/Audit 中。 |
| 使用及审核 | 只允许具备 AI 使用能力且有各业务访问权限的有效员工。首批草稿归创建人。创建、派发、读取、审核分别校验当前权限。转入现有编辑器后，实际写入仍由各命令核实权限、状态、关系和回执。 |
| `PUBLIC` / `INTERNAL` | 公开输入和已批准的非个人内部字段分开配置。自由输入视为内部文本，要求用户确认已移除个人及机密信息，并过滤明显的联系资料及凭据。过滤器不能证明匿名。联系人摘要由服务端仅投影允许的类别和状态，标识、名称、联系方式、笔记及学生字段不出境。 |
| `STUDENT` | v3.56.0 的六条教育分析独立使用 [education-v1](STUDENT_AI_INTELLIGENCE.md) 假名化投影。每名学生、每个服务商版本、每种用途均须单独核准。调度、草稿读取、审核及业务提交重建授权上下文，服务商不接收真实记录标识。 |
| 专项批准 | 默认阻止可识别个人数据和敏感领域原文。启用个人信息处理前需要明确用途、最小字段、供应商处理/地区/保留政策、当前主体与角色授权，以及对应隐私导出、删除和留存测试。公开数据授权不能作为另一 Provider 处理内部或个人数据的依据。 |
| 禁止出境 | 护照及身份号码、完整签证文件、银行和支付凭据、登录密码、API Key、数据库连接字符串和其他 Secrets。学生功能不得进行心理诊断、人格标签、自动录取、资格、收费或待遇决定。 |
| 删除和保留 | 输入原文与源记录投影不进入通用 AI 台账、审计、日志。临时草稿加密、限制归属和到期，源记录失去访问、删除或变化时取消可用性。涉及可识别个人数据的阶段必须接入主体专用导出和擦除，避免导出其他主体文本。财务和正式业务数据遵循其现有留存合同。 |

## Provider、路由和费用

- OpenAI 使用 Responses 与 Models，Anthropic 使用 Messages 与 Models，Gemini 使用 `generateContent` 与 Models，OpenAI-compatible 使用明确声明的 Chat Completions 合同。模型发现只列候选 ID。结构化输出、视觉、上下文、响应统计及价格另行配置和核实。价格以明确生效的 USD 价表保存，保留当时的计费依据。
- 开通前使用只读模型清单验证凭据和地址。生成诊断属于可能计费的业务请求，采用合成数据及正常预算。凭据写入时独立加密，绑定工作区和 Provider；只返回配置状态。轮换使用新的凭据值及密钥版本，恢复前核对数据库备份和独立密钥备份是否匹配。
- 官方地址固定。兼容地址由服务器按 HTTPS Base URL 明确准入，连接使用受控 DNS 结果，禁用重定向。自建服务需要经过审批的明确地址和固定连接目的地，遵守网络层访问规则。业务容器不继承构建代理，AI 运行时出境配置独立管理并继续校验 TLS。
- 工作区、Provider、用户、业务模块和单次 Route 额度在派发前原子预留，频率和并发一并计入。按固定精度记录 Usage，与供应商账单区分价格估算、待核对费用及无派发记录。缺失 Usage、传输中断及未知请求结果保留对应占用，避免自动重跑。仅在确定未产生推理费用且合同允许的暂态错误下重试或切换，备用模型重新做安全与费用检查。

## 阶段交付及验收

1. **v3.51.x · Phase 1**。配置、策略、预算、短时执行与审核贯通。首批翻译、润色、客户摘要、邮件草稿、任务提取及日程编辑器交接可操作。关闭 AI 或配置缺失时，原有入口仍可完成日常工作。
2. **v3.52.x · Phase 2**。销售及沟通场景使用既有证据、权限和执行命令，覆盖线索、商机、客户、合作渠道和会议。出现个人资料之前先交付相应分类、授权和隐私合同。
3. **V4 Phase 6 · v3.56.0**。独立学生生命周期事实及确定性日期驱动分析。验证授权变动、删除、恢复、证据版本和学生身份有效性。[家长报告草拟](STUDENT_REPORTS.md)在 v3.57.0 使用单独的用途授权和来源版本检查，不能通过学生分析授权自动启用。
4. **v3.54.x · Phase 4**。合同、财务、经营和运营处理具备异步执行与可靠恢复。财务用权威聚合值，合同与导入材料受独立限制。
5. **v3.55.x · Phase 5**。Copilot 工具明确列入业务 Registry，由服务器分配权限、验证参数和复查每步状态。所有写入经过预览、审批及原有命令，无任意 SQL、系统命令或通用网络工具。

每阶段使用虚构记录验证 HTTP Adapter、Web、相关 Worker 与 PostgreSQL，涵盖权限、预算并发、错误回退、未知费用、结构和证据、删除或授权变化及正式操作回执。用固定 Chromium 针对受影响入口验证双语、桌面、移动端和焦点，再按 [候选检查清单](RELEASE_CANDIDATE_CHECKLIST.md) 跑完整门禁。商业模型连接和实际账单只可在另行授权的账号、合成数据及费用额度内验证。

### Provider 协议参考

- [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) · [OpenAI Models](https://developers.openai.com/api/reference/resources/models/methods/list)
- [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) · [Anthropic Models](https://platform.claude.com/docs/en/api/models/list)
- [Gemini Generate Content](https://ai.google.dev/api/generate-content) · [Gemini Models](https://ai.google.dev/api/models)
- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/methods/create) 作为兼容协议参考，具体兼容服务需独立测试。
