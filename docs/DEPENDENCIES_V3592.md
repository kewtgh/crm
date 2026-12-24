# v3.59.2 dependency refresh

The planning project subsequently moved to [Prisma 8 in v3.59.3](DEPENDENCIES_V3593.md).

Versions were checked on 2026-12-24 against [npm registry metadata](https://registry.npmjs.org/),
the [Node LTS release](https://nodejs.org/en/blog/release/v26.15.1) and the
[Next.js support policy](https://nextjs.org/support-policy). The three npm projects use exact
direct pins, lockfiles and npm 12.2.3. Use `npm ci` in each project.

| Scope | Selected versions |
| --- | --- |
| Application | Next.js 16.5.3 (Active LTS), vinext 1.4.9, Kysely 0.29.10, AWS S3 client and presigner 3.1197.0 |
| UI and authentication | Noto Sans SC 5.3.2, lucide-react 1.96.0, ALTCHA 3.9.2, argon2 0.45.3 |
| Spreadsheet processing | read-excel-file 9.3.32, write-excel-file 4.1.23, fflate 0.8.4 |
| Build and tests | Vite 8.4.6, React plugin 6.4.0, RSC plugin 0.5.41, native TypeScript 7.1.2, tsx 4.23.16, ESLint 10.17.0, eslint-config-next 16.5.3 |
| Type definitions | @types/node 26.6.12, @types/react 19.3.4 |
| Resolution overrides | brace-expansion 5.1.6 via the compatibility package, baseline-browser-mapping 2.11.46, browserslist 4.30.0, js-yaml 5.6.1, PostCSS 8.5.35 |
| Email Worker tooling | Wrangler 4.177.0, Miniflare 5.20261217.1, undici 8.14.1, ws 8.23.4 |
| Planning reference | deepmerge-ts 8.0.3, Effect 3.22.6, mysql2 3.27.0 |

## Compatibility and release scope

- Development, CI and the Node image use Node 26.15.1 LTS. The supported host range stays
  `>=26.13.1 <27`. Historical bootstrap tests retain their original runtime. CI uses
  [setup-node 7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0).
  [BuildKit 0.35.2](https://github.com/moby/buildkit/releases/tag/v0.35.2) applies to new
  builders. Existing supported images remain recognized. Review the [host contract](DEPLOYMENT.md)
  before a host change. The refresh installs no host services.
- The ESLint configuration still uses compatibility wrappers for older Next.js plugins.
  Keep the TypeScript 6 API alias for those tools. The native compiler has a separate alias.
  Retain Tailwind 4.3.5 with its matching PostCSS plugin. The older v3 maintenance tag
  would require a CSS and build-system downgrade. Playwright Core 1.66.1 uses Chromium 1260.
- Excel creation now depends on glob expansion in the production tree. The packed compatibility
  package and the resolved upstream implementation must agree even with dev dependencies omitted.
  The lockfile resolves minimatch 11.0.22 for this path, outside the affected range of
  [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w).
  Keep the bounded local braces fork.
- [Prisma 7 remains maintained](https://www.prisma.io/docs/orm/release-status).
  The planning reference uses the 7.10.1 CLI and client together. Prisma 8 removes the
  existing schema workflow and generation commands. Its adoption requires a separate conversion.
  The Prisma 7 config package requires Effect 3. The CRM itself uses PostgreSQL and SQL migrations.
- PostgreSQL 18.7 is the [current patch on the 18 line](https://www.postgresql.org/support/versioning/).
  Moving an existing cluster to 19 requires a planned data migration. No schema, volume,
  production configuration or customer record changes are part of this refresh.

The [previous candidate record](V4_RELEASE_CANDIDATE.md) covers its own source. Production remains
on hold pending the [operator checks](V4_PRODUCTION_RELEASE.md) and authorization for a specific SHA.

## Local verification

The verified Git tree is `359a07022539343213dadfa24ff6037ff8c0ddaa`. This evidence section
is excluded from Docker inputs. The verification image ID is
`sha256:963e4535cceda7dc83c73c9605d60516cde9753bdf0146faf4afae0f872ca290`.

- Clean installs succeeded in all three projects. The final lockfile audits reported zero
  known vulnerabilities. Three Next ESLint plugins still declare older ESLint peer ranges and
  tsconfck reports deprecation. Type checking and lint passed. The email and planning installs
  kept npm's script restrictions for esbuild, workerd, Prisma and its engines.
- 558 application checks passed on the host and in Docker. Of 228 deployment checks, 227 passed
  in Docker. The conditional schema and rollback check passed separately on isolated PostgreSQL
  18.7. The isolated QA bootstrap applied all 172 migrations. All 15 public privacy checks passed.
- The application and Operations images passed isolated Argon2, XLSX round-trip, glob and
  offline S3 signing checks. All 866 files under `dist` matched the verification image by SHA-256.
- The local Docker address pool was exhausted. With two temporary, non-overlapping test subnets,
  the unchanged Compose suite passed database interruption and recovery, Worker heartbeat and
  forward-schema image tag switching with PostgreSQL container and volume identity preserved.
  Both tags used the same application image. An exact production upgrade still needs its baseline.
- The email Worker passed 125 application tests and 83 deployment checks including a no-upload
  Wrangler dry run. Local workerd returned 503 without configuration as expected.
  Prisma schema validation and client generation passed. No live delivery was exercised.
- Chromium 1260 passed six public page and viewport checks plus four targeted CAPTCHA checks.
  An initial run found 11.2px ALTCHA attribution text and an external rejection of a dummy site
  key. The final public run used local ALTCHA. The targeted run intercepted Turnstile and used
  synthetic responses. Both script failure and timeout showed the attribution at 12px.
- Local logs and fingerprints are in `work/deps3592/` (final build in `release/`), with browser
  evidence in `work/browser-qa-chromium-1260/deps3592-release/`. Remote CI remains unverified.
