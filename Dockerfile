# Use the dedicated builder's bundled frontend. All instructions work with BuildKit v0.34.1.

ARG NODE_IMAGE=node:26.13.1-trixie-slim
ARG POSTGRES_IMAGE=postgres:18.7-trixie

FROM ${NODE_IMAGE} AS node-toolchain
ENV npm_config_fetch_timeout=90000 \
    npm_config_fetch_retries=2 \
    npm_config_fetch_retry_mintimeout=1000 \
    npm_config_fetch_retry_maxtimeout=10000
RUN --mount=type=cache,id=lumina-crm-npm,target=/root/.npm,sharing=locked \
    npm_archive=npm-12.2.3.tgz \
    && archive="/root/.npm/$npm_archive" \
    && checksum=a2f98d4517bbe89bdca7513a88e78f43a1fd66be1730eaea81f69e18d86d46f3f75d29762e8fdaf42d4de7f8d194b2ebb2a09e9bfa268067591e96796baca7d5 \
    && if [ -f "$archive" ]; then \
         printf '%s  %s\n' "$checksum" "$archive" | sha512sum -c -; \
       else \
         staging=$(mktemp -d /root/.npm/.toolchain.XXXXXX) \
         && trap 'rm -f -- "$staging/$npm_archive"; rmdir -- "$staging"' EXIT \
         && npm pack --prefer-offline --pack-destination "$staging" "https://registry.npmjs.org/npm/-/$npm_archive" \
         && printf '%s  %s\n' "$checksum" "$staging/$npm_archive" | sha512sum -c - \
         && mv -T -- "$staging/$npm_archive" "$archive"; \
       fi \
    && npm install --global --offline --no-audit "$archive"

FROM ${NODE_IMAGE} AS dependency-inputs
WORKDIR /dependency-inputs
COPY package.json package-lock.json .npmrc ./
COPY scripts/prepare-docker-dependencies.mjs /tmp/prepare-docker-dependencies.mjs
RUN node /tmp/prepare-docker-dependencies.mjs

FROM node-toolchain AS dependency-install-base
WORKDIR /app
ENV CI=true \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=dependency-inputs /dependency-inputs/ ./
COPY vendor/ ./vendor/

FROM dependency-install-base AS dependencies
RUN --mount=type=cache,id=lumina-crm-npm,target=/root/.npm,sharing=locked \
    npm ci --prefer-offline --no-audit \
    && rm -f node_modules/.package-lock.json

FROM dependencies AS build
WORKDIR /app
COPY . .
RUN npm run build:raw

FROM build AS verification
RUN npm run typecheck:raw \
    && npm run lint:raw \
    && npm run test:contracts:raw \
    && npm run test:deploy:raw

FROM dependency-install-base AS production-dependencies
# Run the locked production install with its native hooks. The mount holds downloads only.
RUN --mount=type=cache,id=lumina-crm-npm,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --prefer-offline --no-audit \
    && rm -f node_modules/.package-lock.json

FROM ${NODE_IMAGE} AS application
ARG LUMINA_VCS_REF=unknown
LABEL com.lumina.crm.managed="true" \
      com.lumina.crm.repository="kewtgh/crm" \
      com.docker.compose.project="lumina-crm" \
      org.opencontainers.image.source="https://github.com/kewtgh/crm" \
      org.opencontainers.image.revision="${LUMINA_VCS_REF}"
ENV NODE_ENV=production \
    PORT=3200 \
    NEXT_TELEMETRY_DISABLED=1 \
    HOME=/home/lumina \
    XDG_CACHE_HOME=/tmp/lumina-cache \
    PATH=/app/node_modules/.bin:$PATH
RUN groupadd --gid 10001 lumina \
    && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/lumina lumina
WORKDIR /app
COPY --from=production-dependencies --chown=lumina:lumina /app/node_modules ./node_modules
COPY --from=build --chown=lumina:lumina /app/dist ./dist
COPY --chown=lumina:lumina package.json package-lock.json ./
COPY --chown=lumina:lumina \
    lib/email-delivery-runtime.mjs \
    lib/invitation-credential-crypto.mjs \
    lib/contract-extraction-engine.mjs \
    lib/contract-extraction-parser.mjs \
    lib/contract-document-engine.mjs \
    lib/contract-document-files.mjs \
    lib/contract-document-configuration.mjs \
    ./lib/
COPY --chown=lumina:lumina \
    scripts/bootstrap-admin.mjs \
    scripts/container-entrypoint.mjs \
    scripts/db-backup.mjs \
    scripts/db-backup-state.mjs \
    scripts/db-bootstrap.mjs \
    scripts/db-migrate.mjs \
    scripts/deployment-schema-evidence.mjs \
    scripts/db-restore-test.mjs \
    scripts/db-verify-migrations.mjs \
    scripts/process-calendar-deliveries.mjs \
    scripts/process-communication-deliveries.mjs \
    scripts/process-generated-jobs.mjs \
    scripts/process-integration-sync.mjs \
    scripts/process-notification-outbox.mjs \
    scripts/process-reminders.mjs \
    scripts/process-webhook-inbox.mjs \
    scripts/process-worker-cycle.mjs \
    scripts/run-worker-loop.mjs \
    scripts/verify-application-runtime-closure.mjs \
    scripts/worker-healthcheck.mjs \
    scripts/worker-heartbeat.mjs \
    scripts/worker-schema-check.mjs \
    ./scripts/
COPY --chown=lumina:lumina \
    scripts/lib/backup-crypto.mjs \
    scripts/lib/backup-policy.mjs \
    scripts/lib/backup-protection.mjs \
    scripts/lib/bounded-concurrency.mjs \
    scripts/lib/delivery-webhook.mjs \
    scripts/lib/deployment-runtime.mjs \
    scripts/lib/deployment-schema.mjs \
    scripts/lib/production-deploy-workflow.mjs \
    scripts/lib/production-release-health.mjs \
    scripts/lib/notification-delivery-protocol.mjs \
    scripts/lib/worker-process-diagnostics.mjs \
    scripts/lib/worker-container-health.mjs \
    scripts/lib/worker-database.mjs \
    scripts/lib/worker-object-store.mjs \
    scripts/lib/contract-extraction-worker.mjs \
    scripts/lib/contract-extraction-thread.mjs \
    scripts/lib/contract-document-worker.mjs \
    scripts/lib/commission-privacy-export.mjs \
    scripts/lib/student-success-privacy-export.mjs \
    scripts/lib/lead-pool-privacy-export.mjs \
    scripts/lib/contact-intelligence-privacy-export.mjs \
    scripts/lib/contract-enrollment-privacy-export.mjs \
    scripts/lib/enrollment-privacy-export.mjs \
    scripts/lib/application-privacy-export.mjs \
    scripts/lib/workflow-privacy-export.mjs \
    scripts/lib/milestone-privacy-export.mjs \
    ./scripts/lib/
COPY --chown=lumina:lumina deploy/libexec/lumina-host-contract.mjs deploy/libexec/host-runtime-contract.json deploy/libexec/host-compatibility-catalog.json ./deploy/libexec/
COPY --chown=lumina:lumina db ./db
COPY --chown=lumina:lumina templates/contracts ./templates/contracts
USER 10001:10001
RUN node scripts/verify-application-runtime-closure.mjs
EXPOSE 3200
ENTRYPOINT ["node", "scripts/container-entrypoint.mjs"]
CMD ["web"]

FROM ${POSTGRES_IMAGE} AS operations
ARG LUMINA_VCS_REF=unknown
LABEL com.lumina.crm.managed="true" \
      com.lumina.crm.repository="kewtgh/crm" \
      com.docker.compose.project="lumina-crm" \
      org.opencontainers.image.source="https://github.com/kewtgh/crm" \
      org.opencontainers.image.revision="${LUMINA_VCS_REF}" \
      com.lumina.crm.image-kind="operations"
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOME=/home/lumina \
    XDG_CACHE_HOME=/tmp/lumina-cache \
    PATH=/app/node_modules/.bin:/usr/lib/postgresql/18/bin:$PATH
COPY --from=application /usr/local /usr/local
COPY --from=application /usr/lib/*-linux-gnu/libatomic.so.1.* /usr/local/lib/
RUN ldconfig
RUN groupadd --gid 10001 lumina \
    && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/lumina lumina
WORKDIR /app
COPY --from=application --chown=lumina:lumina /app /app
USER 10001:10001
RUN node scripts/verify-application-runtime-closure.mjs
ENTRYPOINT ["node", "scripts/container-entrypoint.mjs"]
CMD ["backup"]
