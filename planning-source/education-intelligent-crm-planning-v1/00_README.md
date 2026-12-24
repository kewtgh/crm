# Education Relationship CRM 规划与Schema交付包

## 1. 包含内容

| 文件 | 内容 |
|---|---|
| `01_PRD.md` | 完整产品需求、业务规则、非功能需求、MVP边界和指标 |
| `02_PAGE_INFORMATION_ARCHITECTURE.md` | 一级导航、页面、路由、Tab、列表字段、筛选和交互 |
| `03_DATA_MODEL_AND_POSTGRESQL_DESIGN.md` | 领域模型、聚合边界、历史策略、多租户、搜索和事务设计 |
| `04_ENGINEERING_TASK_PLAN.md` | Phase 0—8、Epic、任务、依赖和验收标准 |
| `05_ACCEPTANCE_CRITERIA.md` | MVP上线验收清单 |
| `06_SEED_DICTIONARIES.md` | 初始课程、职位、Pipeline、权限和质量规则建议 |
| `prisma/schema.prisma` | 保留原有模型的 PSL 源文件 |
| `prisma.config.ts` | Prisma 8.0.1 的 PostgreSQL 18 合同配置 |
| `src/prisma/contract.json`、`contract.d.ts` | 可重新生成的运行合同及类型声明 |
| `prisma/migrations/0001_domain_constraints.sql` | PostgreSQL扩展、CHECK、部分唯一索引和搜索索引 |
| `docs/ERD.mmd` | Mermaid核心关系图 |
| `.env.example`、`manifest.json` | 原始规划交付资料，当前脚本不使用其中的连接或旧检查结果 |
| `package.json` | 精确依赖版本、合同生成和独立验收命令 |

## 2. 推荐阅读顺序

1. PRD；
2. 页面信息架构；
3. 数据模型说明；
4. Schema与原生SQL；
5. 工程任务计划；
6. 验收和初始字典。

## 3. Schema使用方式

```bash
npm ci
npm run prisma:emit
npm run typecheck
npm test
docker pull postgres:18.7-trixie
npm run test:postgres
```

使用仓库固定的 Node 26.15.1 和 npm 12.2.3，在本目录运行。已有对应镜像时可省略拉取。
修改模型后重新生成并一同提交两份合同文件。需要离线审查迁移时，在独立规划副本中使用
`npm run prisma:plan -- --from @empty --name planning`，不要向 CRM 迁移目录写入文件。

数据库测试自行启动本地 Docker 临时实例，只绑定回环地址，使用内存数据目录和随机凭据。
迁移计划、签名及测试数据都限于该次验证。无需设置数据库地址，脚本不读取 CRM 的
`DATABASE_URL`。不要手工连接 CRM 或生产数据库。详见[升级记录](../../docs/DEPENDENCIES_V3593.md)。

## 4. 重要说明

- 这是可进入工程评审的V1设计，不是已经运行过生产迁移的成品应用。
- Schema已执行文本结构、定义重复、关系命名配对和括号平衡检查。
- 验收使用 Prisma 8 的合同生成、迁移、数据库核对和实际 ORM 读写。
- PostgreSQL补充SQL假设Prisma已先创建对应表；不要把该文件单独作为第一条迁移直接执行。
- 字段、字典、权限和 Pipeline 的验证仅使用虚构样本。
- 未成年人和家庭数据的保留期限、同意机制和跨境存储要求需要根据实际运营地区做法律评审。

## 5. 建议第一阶段实施范围

首个可用版本优先完成：

1. Workspace、用户、团队、权限和审计；
2. 学校、部门、Person和任职历史；
3. 家庭、学生、监护关系和学籍；
4. Lead、Opportunity、Activity和Task；
5. CSV/XLSX导入；
6. 学生自动升年级；
7. 基础报告；
8. AI提取与摘要基础版。

不建议在上述领域关系稳定前优先开发高级AI、开放式报表或外部门户。
