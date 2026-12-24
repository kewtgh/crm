# v3.59.3 · Prisma 8 与环境一致性

基线为 v3.59.2，`eb6e0f78a2f865e44fdcc6722d224ba1ca360c71`。
适用范围只有[规划项目](../planning-source/education-intelligent-crm-planning-v1/00_README.md)。
依据 [PostgreSQL 升级指南](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql)
及[版本支持政策](https://www.prisma.io/docs/versioning-and-support)采用正式版 8.0.1。

| 环境 | 安装与执行边界 |
| --- | --- |
| 开发与 CI | Node.js 26.15.1 LTS、npm 12.2.3。各项目用独立锁文件运行 `npm ci`。历史 Bootstrap 测试继续单独使用原工具链。 |
| CRM 与生产镜像 | Next.js 16.5.3、Kysely 0.29.10、pg 8.23.1、PostgreSQL 18.7。Docker 构建排除规划目录，原生 SQL 迁移和权限保持原有归属。 |
| 邮件 Worker | 独立的 Wrangler 开发工具链，无 Prisma 依赖。 |
| 浏览器验收 | Playwright Core 1.66.1、Chromium 1260。 |
| 规划项目 | CLI、orm-postgres、orm-framework、orm-family-sql、orm-target-postgres、orm-toolchain 均精确锁定 8.0.1。使用 pg 8.23.1、@types/pg 8.23.1、temporal-polyfill 1.0.9 和 TypeScript 7.1.2。 |

## 模型与迁移

规划项目没有线上数据库、已部署的 Prisma 迁移链或应用查询调用方。保留原来的 PSL 模型和原始补充 SQL，
移除旧生成器、Client、旧配置及不再需要的依赖覆盖。`prisma7Schema()` 只负责读取模型。
运行时由 `@prisma/orm-postgres` 加载 `contract.json`，类型来自一同提交的 `contract.d.ts`。
CI 重新生成并比较合同，严格检查类型。生成文件中的空类型映射只在该文件的 ESLint 规则中允许。

命令见[规划项目说明](../planning-source/education-intelligent-crm-planning-v1/00_README.md)。
离线生成不加载 CRM 的环境文件。测试只对自行创建的临时数据库执行迁移，离线规划从空库开始，
测试结束清理迁移图、容器和内存数据。补充 SQL 只在基础结构通过 `db verify` 后执行一次，
由独立的 SQL 和 ORM 断言验收。禁止把规划迁移、签名或同步命令用于 CRM 数据库。
原始 `manifest.json` 保留为历史交付清单，不作为当前版本验收依据。

## 依赖检查

规划锁文件不包含旧 CLI、Client、adapter-pg 或旧引擎。Prisma 8 CLI 的开发工具
`@prisma/dev` 仍间接带入 7.2.0 的 debug、get-platform 和 query-plan-executor，
均为仅开发依赖。实际读写使用 8.0.1 运行库。CLI 的文件追踪依赖通过
`@mapbox/node-pre-gyp` 引入有[已知通告](https://github.com/advisories/GHSA-25mm-r35j-6hgm)
的 tar 7，已限定在该路径覆盖为 8.2.0，并测试合成文件压缩和解压。
保留 npm 安装脚本限制。CLI 的部分传递工具有弃用提示，主项目仍有原有 ESLint 插件 peer 提示。

## 开发环境结构对照

先用原 7.10.1 工具离线导出空库建表 SQL，再在同一个临时 PostgreSQL 18.7 实例的两个独立库
分别应用旧 SQL 和新规划，均执行原始补充 SQL。按目录中的字段、类型、可空性、约束定义及索引定义核对，
忽略自动生成的对象名。1,084 列、418 个枚举值、381 项键及检查约束、253 个索引一致。
208 个默认值中 125 个表达式相同。其余差异为 75 个事务时间戳、7 个空数组和 1 个
numeric 常量的写法，已在 PostgreSQL 中验证对应值相等。

真实读写覆盖 UUID、枚举、JSON、闰日、毫秒时间戳、超过 JavaScript 安全整数范围的定点金额、
数组和复合主键。重复键、无效外键及负预算被拒绝。数据库含 79 张表、58 个枚举、
6 个复合主键、237 个外键和 pg_trgm、unaccent、btree_gist 扩展。重复执行迁移后数据仍可读。
以上为虚构数据下的独立规划验证。生产精确升级与恢复仍受[候选门禁](V4_RELEASE_CANDIDATE.md)限制。

## v3.59.3 本地验收

测试 Git tree 为 `ff6281f34d27a7bfa577c4bf3f94089393c428ca`，验证后仅追加本节。
验证镜像 ID 为 `sha256:dc815e836dc21fd31eb46042ee90006efca3a65588850b09ad48f41fa8ebb6e1`。
与基线逐文件核对 172 个 CRM 迁移和 1 个规划补充 SQL 的 Git blob 与 SHA-256，
CRM 迁移摘要仍为 `6f1246bbbfd2ab80a261b8d98487c218ad9de2572be5fa90c5216d8174785b33`。

| 验证 | 本地结果 |
| --- | --- |
| 独立安装 | 三个项目均完成 npm ci，锁文件审计各 0 个已知漏洞。 |
| 规划项目 | 合同重复生成逐字节一致，严格类型检查及 3 项测试通过。PostgreSQL 18.7 迁移、验证、读写、异常拒绝与重放通过。 |
| CRM 与邮件 | 版本和主机合同、Typecheck、Lint、558 项应用契约、125 项 Worker 测试、15 项公开隐私检查通过。 |
| Docker verification | 构建、类型检查、Lint 及 558 项应用契约通过。部署契约 227 项通过，1 项因无数据库连接跳过，另用隔离 PostgreSQL 补验通过。验证镜像不含规划目录及 Prisma。 |
| CRM 回归 | 另一个隔离数据库从零应用 172 个原生迁移。使用验证镜像的构建，Chromium 1260 公开页阶段 6 项桌面及手机视口检查通过。 |

本地原始证据在 `work/prisma3593/` 和 `work/browser-qa-chromium-1260/prisma3593/`。
未运行远端 CI、完整浏览器矩阵或生产演练，未访问生产环境。
