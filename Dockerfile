# Atavus in one container. Everything it keeps is in /data.
#   docker compose up -d --build      (see compose.yaml and docs/DOCKER.md)

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
RUN corepack enable
# what is installed changes less often than the code: a layer of its own
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/gedcom/package.json packages/gedcom/
COPY packages/geo/package.json packages/geo/
COPY packages/gramps/package.json packages/gramps/
COPY packages/layout/package.json packages/layout/
COPY packages/model/package.json packages/model/
COPY packages/store/package.json packages/store/
COPY packages/treeview/package.json packages/treeview/

# the web app, and all tools: also what the tests run in (--target build)
FROM base AS build
RUN pnpm install --frozen-lockfile --filter '!@atavus/spike'
COPY . .
RUN pnpm build

# the server in a few files, with what it needs and nothing else
FROM build AS packed
RUN node apps/api/portable/pack.mjs /packed

FROM node:22-bookworm-slim AS runtime
# letters for the charts in a Word file, which are drawn as pictures here
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig-config fonts-liberation && rm -rf /var/lib/apt/lists/*
COPY --from=packed /packed /app
RUN mkdir /data && chown node:node /data

ENV NODE_ENV=production HOST=0.0.0.0 PORT=5181 \
    ATAVUS_WEB=/app/web ATAVUS_TREES=/data/trees ATAVUS_PLACES=/data/places ATAVUS_BACKUPS=/backups
USER node
VOLUME /data
EXPOSE 5181
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
WORKDIR /app
CMD ["node", "--disable-warning=ExperimentalWarning", "server.mjs"]
