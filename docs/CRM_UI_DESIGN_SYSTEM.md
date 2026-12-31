# CRM UI 设计规范

按[UI 验收标准](UI_ACCEPTANCE_STANDARD.md)分别记录视觉、布局、交互、权限、可访问性及前后证据。

## v3.67.1 · [综合验收与启用条件](PHASE_10_INTEGRATED_ACCEPTANCE.md)

实际消耗登记复用产品运营页面、PageHeader、日期输入和中英文反馈。界面仅显示已指派计划、主体、本人实际数量、单位、日期及核验状态，金额信息由原财务页面独立授权。

## v3.67.0 · [产品经济性](PRODUCT_ECONOMICS.md)

经济性使用 PageHeader、SearchableSelect、DateInput 和 MetricStrip。选择范围和已分析范围分别呈现。比较表右对齐，窄屏仅表内横向滚动。受限、未知与零值应有不同文案。

## v3.66.0 · [产品成本管理](PRODUCT_COST_MANAGEMENT.md)

成本页面沿用目录筛选与表单，区分源金额、有效净额、余额及待审核分配。

## v3.65.0 · [产品运营](PRODUCT_OPERATIONS.md)

计划详情分区显示准备事项、资源和复盘，实时指标按需加载。

## v3.64.0 · [产品设计与服务定义](PRODUCT_DESIGN_AND_SPECIFICATION.md)

服务设计使用分区编辑、文本状态、顺序按钮和按需版本对照。

## v3.63.0 · Phase 10A

[产品战略与规划](PRODUCT_STRATEGY_AND_PLANNING.md)采用现有页面标题、一级标签、可搜索选择器与局部滚动看板。

CRM 工作区统一使用 **Professional Teal**。业务页面以一条可读的标题、清晰的当前任务和容易找到的操作为起点。既有导航、品牌标识、语言、时区和业务权限由原有接口负责。

## 设计令牌

`app/globals.css` 的 `:root` 定义全站令牌。业务组件使用下列变量，现存别名在同一处映射。`workspace-theme.css` 提供导航空间识别色，应用在模块图标、少量标题装饰和选中状态。业务状态使用各自的语义色和明确的状态文字。

| 用途 | CSS 变量 | 色值 |
|---|---|---|
| 主操作、悬停、浅底 | `--brand`、`--brand-hover`、`--brand-soft` | `#176B79`、`#125866`、`#EAF3F5` |
| 侧栏、画布、表面 | `--sidebar`、`--canvas`、`--surface` | `#143540`、`#F3F6F8`、`#FFFFFF` |
| 分隔线、需要可辨识的输入边框 | `--line`、`--control-border` | `#DDE4E8`、`#80919D` |
| 主文字、次文字 | `--ink`、`--muted` | `#182B35`、`#5D707D` |
| 成功、信息、警告、危险 | `--success`、`--information`、`--warning`、`--danger` | `#287A5B`、`#2563A6`、`#935E16`、`#C24141` |

白色文字在主操作底色上为 6.15:1，次文字在画布上为 4.74:1，常用状态文字在配套浅底上为 4.60–5.53:1，标准输入边框与白底为 3.25:1。新增用色按其实际相邻的背景或前景检查 WCAG AA。[文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [非文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

使用既有 Inter／中文系统 sans-serif 字体栈。模块与实体标题为 26–28 px、700 字重。区块标题 18 px，子标题 16 px，正文 14 px，辅助说明 12–13 px。指标使用 26–32 px 的等宽数字，列内对齐，金额保留币种。间距以 4 px 为基础。表面和主要容器使用 12 px 圆角和细边框，默认控件使用 8 px 圆角，桌面 40 px、窄屏和粗指针 44 px。紧凑列表中的次要操作应保留可识别的焦点和可达的键盘路径。

## 结构与复用

| 组件或模式 | 负责的显示与交互 |
|---|---|
| `AppShell` 与 `.page-stack` | 侧栏、Topbar 和主内容。页面内容在可用宽度内伸展，统一使用页面容器与间距。保留现有侧栏收合和移动抽屉。 |
| `PageHeader` | 每个模块页面的单一 H1。说明、日期、状态与操作按需显示。`WorkspaceIconContext` 通过导航注册表获得 `UiIcon`。窄屏操作自然换行。 |
| `RecordHeader`、`ResponsiveDetailLayout`、`DetailTabs` | 具体学生、家庭、机构、联系人或任务的身份、头像、上下文与操作。详情主列和侧栏按内容与可用宽度换列。保留较长的双语名称、键盘 Tab 导航和焦点。 |
| `SectionHeader`、`.surface`、`.data-surface` | 共享容器和区块标题，可加入有业务含义的图标或操作。相邻卡片可对齐，长内容自然增长。 |
| 按钮、`SearchField`、原生输入与 `SearchableSelect` | 共享颜色、尺寸、间距和焦点规则。主要操作使用 `.primary-button`，配套操作使用 `.secondary-button`，危险操作保留确认和授权。图标按钮提供可访问名称。 |
| `FilterBar`、`SearchFilterBar`、`FilterToolbar` | 字段标签与输入分层。搜索、下拉、统计和清除按可用宽度排列。沿用原有筛选参数、高级筛选草稿和分页读回。 |
| 数据表、`MetricStrip`、分页 | 文本从可读的列起点对齐，数字和金额右对齐或成列，使用等宽数字。窄屏按业务保留已有记录行或把横向滚动限制在表容器。 |
| `EmptyState`、`AttentionPanel`、`DataLoadError`、`InlineMessage` | 分别呈现空结果、筛选无匹配、访问受限、部分来源不可用和读取失败。数据仍在读取时显示加载反馈。失败时如仍有旧结果，保留其可见性并说明状态。 |
| `AccessibleDrawer`、`ConfirmDialog`、`MoreActions`、`Toast` | 复用现有焦点回归、键盘操作、确认、未保存保护和提交反馈。粘附操作栏用于抽屉内的长表单，页内表单的操作紧随字段。 |

标题和可读文字沿用字典。装饰图标从可访问名称中排除。选择图标时使用业务含义，例如学生、任务、提醒和财务。移动端测试覆盖换行、触控高度、键盘可达与文档溢出。空状态保留完成任务所需的解释和入口。

## 日期控件

- `DateInput` 支持日、月、年、当地日期时间及时间。可键入标准格式或既有紧凑格式，也可打开日历选择。年份网格支持直接输入目标年份。日期面板使用浏览器顶层显示，保持在现有 Drawer 的 DOM 与焦点范围内。
- `DateRangePicker` 的起止字段沿用调用方指定的表单名称。手动输入可直接提交，弹窗草稿仅在确认时写入；取消、Escape 和点击外部均丢弃草稿。宽屏显示相邻两个月，窄屏显示一个月。选择同一天可以形成有效范围。
- 日、月、年分别提交 `YYYY-MM-DD`、`YYYY-MM`、`YYYY`。只有调用方提供 `allowedPrecisions` 时才显示精度切换。需要更细精度时重新选择相应日期。支持「至今」的调用方须明确启用，并通过 `openEnded` 或指定的布尔表单字段区分空结束日期与持续状态。
- 合同期限、Cohort 起止、经营分析期间及学生跟进筛选使用固定日精度。学年继续由 `AcademicYearInput` 表达。双月日程使用同一个月份跳转面板和既有日程加载流程。

## 样式归属

| 文件 | 当前职责 |
|---|---|
| `app/globals.css` | 设计令牌、焦点、AppShell 基础、通用按钮和表单控件、基础表面、空状态和分页。 |
| `app/ui-system.css` | 共享标题、详情布局、SectionHeader、指标、提醒面板与语义化布局。统一标题设计接管旧欢迎条及各模块标题的独立字号。 |
| `app/workflow-experience.css` | 搜索筛选和行动筛选布局、常用入口与操作行。筛选对齐由共享控件高度和底部对齐提供。 |
| `app/workspace-theme.css` | 空间识别色和选中状态。原先的标题结构、整卡渐变和按指标卡位置着色已撤除。 |
| `app/workspace-density.css`、`app/operations-usability.css` | 业务密度、图表系列、详情或专属工具的布局。学籍修正布局归回业务样式。 |
| `app/v200.css`、`app/v220.css`、`app/v220-quality.css`、`app/v220-operations.css`、`app/v270.css` | 保留业务列表、指标、渠道、审批、导入等仍有消费者的类。旧全局主题覆盖、统一将行内元素压成 12 px 的规则，以及行动中心自有空状态样式已移除。 |
| `app/communications-workspace.css`、`app/approval-workspace.css` | 消息线程、通信表单与审批工作区的专属布局。 |

新增共享样式写入相应来源，业务 CSS 只描述该域的结构与密度。相同表现优先复用组件和令牌。使用定位与更高选择器优先级前，先检查布局、媒体查询及已有规则。

## 页面覆盖与验收

页面由 `lib/navigation-destinations.ts` 发现。模块标题接入覆盖工作台、行动中心、任务、日历、客户通信、机构、联系人、学生、家庭、项目参与、升学申请、学生支持、学年升级、线索、商机、产品、合同、财务、收入、渠道佣金、增长、管理总览、渠道统计、销售业绩、报表、消费、导出、导入、数据质量、去重、清理、工作流、教务、隐私、辅助工作区、个人审批与回收、管理后台和个人设置。实体详情沿用各自的权限、数据和编辑入口。

使用 Chromium 1260 的既有 `ui-system` 阶段对真实本地生产构建检查导航头部、代表性业务类型和 DOM 几何。工作台、行动中心和学生目录覆盖 1920 × 1080、1440 × 900、1366 × 768、768 px 与 390 px，以及简体中文和英文。使用独立 PostgreSQL 和虚构身份。故障、部分结果及重试可使用同一工作流的组件夹具测试，证据应标明来源。整改前后截图、私有参考和运行结果保存在 Git 忽略的 `work/browser-qa-chromium-1260/`。

`npm run qa:chromium-1260` 使用 `QA_PHASE=ui-system` 选择共享组件阶段。实际路由检查使用回环地址上的生产构建与名为 `lumina_crm_ui_qa` 的独立迁移库。设置 `QA_UI_SYSTEM_REAL=examples` 检查五个视口，`destinations` 遍历导航注册表，`records` 读回虚构记录并验证只读路径。导航检查可用 `QA_UI_SYSTEM_LOCALE` 选择语言，用 `QA_UI_SYSTEM_SPACES` 指定逗号分隔的导航区，保持每个阶段可单独运行。

## 客户洞察 / Customer Intelligence

理解客户需求，以研究证据驱动产品改进。

客户关系下的「客户洞察」同时匹配 `/customer-research` 与 `/product-improvement`。一级导航用标准 page-tabs 展示概览、研究项目与客户需求。需求库、覆盖矩阵、产品改进和需求分类使用下划线二级导航。项目详情保留项目名、成员角色和项目内导航。两个入口使用相同的 education.view 页面门禁，各项读取与操作仍由独立领域授权。筛选区的选择器在浮层展示结果，单选不显示多选计数。

### Communication Center · /messages

Use the existing communication tabs above the compact header. Wide layouts show a collapsible context panel. Below 1360 px use the context drawer. At 760 px and below an explicit thread URL opens detail and Back preserves list filters. Quick views apply the existing open/closed or delivery predicates. Advanced filters combine state, purpose and delivery. Only pagination gives an authorized total.

The optional no-store context read uses the authorized thread identity and contact visibility, owner and channel/purpose consent under database policies. Up to five visible family links require education access. An unavailable context never grants permission to send. The send command still checks consent, restrictions and do-not-contact. Text remains plain. Current contact email identifies the contact and does not certify a historical delivery address.

### Sidebar and workspace navigation · v3.62.4

Use [the destination map](NAVIGATION.md) for current placement. Keep one scrollable rail. The current group stays open. Other groups can be expanded independently. Workspace route links use aria-current and retain document navigation for protected administration pages. Only the current child provides an H1. Dashboard relationship health uses the existing workspace metric. Account preferences and security remain in the profile menu.

## v3.68.0

财务页将购买方及服务筛选收进可展开区域，保留已应用提示。报价版本在详情抽屉分页，合计与服务包数量分别标示。收入页按当前主体延迟加载政策和责任。跨语言代码与名称去重，已审批下载按实际格式标示。
