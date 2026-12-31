# Lumina CRM 文档索引

先看[开发规范](../AGENTS.md)、[按领域适用的工程约束](DEVELOPMENT_CONTRACTS.md)和[当前版本状态](IMPLEMENTATION_STATUS.md)。判定现状时核实当前命令、最后生效的迁移、策略和实际消费者。遇到冲突时记录并修正现行合同，原始验收记录保持原样。

## 现行业务合同

| 领域 | 权威入口 |
| --- | --- |
| 客户关系、家庭、教育服务 | [业务关系基数](BUSINESS_RELATION_CARDINALITY.md)、[学生身份与恢复](STUDENT_IDENTITY_LIFECYCLE.md)、[服务连续性](BUSINESS_CONTINUITY.md) |
| 学生生命周期 | [生命周期](STUDENT_LIFECYCLE_V4.md)、[批次与报名](COHORT_ENROLLMENT_ARCHITECTURE.md)、[入学申请](ADMISSIONS_ARCHITECTURE.md)、[学生支持](STUDENT_SUCCESS_ARCHITECTURE.md)、[进度](STUDENT_PROGRESS_TRACKING.md) |
| 客户洞察 | [研究、用途与需求](CUSTOMER_RESEARCH.md)、[需求覆盖及产品改进](PRODUCT_IMPROVEMENT.md) |
| 产品身份、规划和交付 | [战略与概念](PRODUCT_STRATEGY_AND_PLANNING.md)、[定义版本、报价和合同](PRODUCT_DESIGN_AND_SPECIFICATION.md)、[运营](PRODUCT_OPERATIONS.md) |
| 成本与经营 | [管理成本](PRODUCT_COST_MANAGEMENT.md)、[经营指标](PRODUCT_INTELLIGENCE.md)、[经济性及 MANAGEMENT_1](PRODUCT_ECONOMICS.md)、[管理分析](MANAGEMENT_INTELLIGENCE_ARCHITECTURE.md) |
| 渠道、商务与收入 | [协议、佣金、退款冲回](CHANNEL_COMMERCIAL_ARCHITECTURE.md)、[合同模板](CONTRACT_TEMPLATE_ARCHITECTURE.md)、[配置与启用](REVENUE_CONFIGURATION.md)、[收入基础与主体职责](REVENUE_R5A_FOUNDATION_VERIFICATION.md)、[收退款归属](REVENUE_R5E_CASH_APPLICATION_VERIFICATION.md)、[Revenue 集成边界](REVENUE_R5G_INTEGRATED_CLOSURE.md) |
| 授权及隐私 | [权限和自动化约束](DEVELOPMENT_CONTRACTS.md)、[用途与擦除](CUSTOMER_RESEARCH.md)、[岗位权限](PRODUCT_OPERATIONS.md)、[主体职责](PRODUCT_ECONOMICS.md)、[公开数据约束](PUBLIC_REPOSITORY_PRIVACY_AUDIT.md) |
| AI | [Gateway 架构](AI_INTEGRATION_ARCHITECTURE.md)、[参与矩阵](AI_INTEGRATION_MATRIX.md)、[平台管理](AI_PLATFORM_ADMIN.md) |

## 开发、验证和运行

- [导航注册](NAVIGATION.md)与[设计系统](CRM_UI_DESIGN_SYSTEM.md)定义信息架构和组件行为。[UI 验收](UI_ACCEPTANCE_STANDARD.md)定义渲染、交互与复核证据。
- [回归规范](REGRESSION_TESTING.md)与[工程治理](ENGINEERING_GOVERNANCE.md)说明实际套件、执行环境和结果边界。
- 发布前按[候选检查表](RELEASE_CANDIDATE_CHECKLIST.md)核对。生产运维必须另获授权，依次查阅[Bash 发布](PRODUCTION_BASH_RELEASE.md)、[存储治理](PRODUCTION_STORAGE.md)和[备份恢复](BACKUP_RESTORE.md)。

## 历史与规划

- [Phase 9](PHASE_9_INTEGRATED_ACCEPTANCE.md)、[Phase 10](PHASE_10_INTEGRATED_ACCEPTANCE.md)、[v3.68.0 集中修复](V368_RELEASE_CONSOLIDATION.md)记录当时实际输入和已知限制。岗位和隐私行为以对应版本已生效的权限及任务合同为准。
- [v3.47 复核](V347_VERIFICATION.md)、[早期审计](AUDIT_2026-07-17.md)及日期命名的审计、复验和专项结果仅提供历史依据。
- [历史迁移规划](POSTGRESQL_SELF_HOSTED_MIGRATION_EXECUTION_PLAN_2026-07-29.md)不再指导当前迁移执行，沿用正式迁移命令和候选检查表。早期部署计划由现行 Bash 手册接替。
- [可靠性计划](DEPLOYMENT_RELIABILITY_PLAN.md)、[路线选择](V324_ROADMAP_DECISION.md)和独立规划工程用于追溯设计选择。未实施建议须另立范围，不能据此认定已上线或已有授权。
