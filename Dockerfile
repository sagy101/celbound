# Node 24.24.0 (matches mise.toml), Debian bookworm-slim, pinned by tag and digest.
# Same base in both stages so a native build (better-sqlite3, T5) matches the runtime libc.
# Digest = multi-arch index for node:24.24.0-bookworm-slim (docker.io registry API).
ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

FROM litestream/litestream:0.5.20@sha256:476fc859510fdf28362ba41919ac43e74d3a60ece4adba7db188d0e1f534587e AS litestream

# Verify the exact notice bundle without a bind mount, which Railway rejects.
FROM ${NODE_IMAGE} AS notices
WORKDIR /notices
COPY LICENSE THIRD-PARTY-NOTICES.md SHA256SUMS ./
COPY licenses/ licenses/
COPY scripts/verify-notices.ts /tmp/verify-notices.ts
RUN node /tmp/verify-notices.ts && chmod -R a=rX .

FROM ${NODE_IMAGE} AS build
WORKDIR /app
# No git in the image, so lefthook's postinstall cannot work.
ENV LEFTHOOK=0
# corepack activates the exact pnpm from package.json; it stays in this stage only.
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# --ignore-scripts: skips the lefthook and @railway/cli (binary download) postinstalls,
# which the image does not need. Prepare the native SQLite module explicitly.
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm rebuild better-sqlite3
COPY . .
ARG VITE_FEEDBACK_ORIGIN
RUN pnpm build && node scripts/build-operator.ts

FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    DATA_DIR=/data \
    PORT=3000
WORKDIR /app
# /data is the Railway volume mount point. Railway mounts volumes root-owned, so the
# entrypoint starts as root, chowns /data, then drops to the non-root `node` user.
RUN mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/.output ./.output
# Offline-built, operator-only commands. No route or automatic invocation.
COPY --from=build /app/dist/operator/capture-discover.mjs /app/dist/operator/research.mjs ./operator/
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
# Go uses system trust roots for HTTPS to R2.
COPY --from=litestream /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
# Only the configuration template is public. Credentials come from the environment.
COPY --chmod=0644 litestream.yml /etc/litestream.yml
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod 755 /usr/local/bin/docker-entrypoint.sh
# Keep notices outside the served application and data volume.
COPY --from=notices /notices/ /usr/share/doc/celbound/
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", ".output/server/index.mjs"]
