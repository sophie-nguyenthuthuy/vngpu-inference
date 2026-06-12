# syntax=docker/dockerfile:1.7
#
# Multi-stage build for the vngpu gateway.
#   - `deps`  : install workspace deps with pnpm fetch (cacheable across PRs)
#   - `dev`   : full source mount for `pnpm dev`, used by docker-compose
#   - `build` : compile TS
#   - `prod`  : distroless runtime, non-root, read-only fs
#
# pnpm fetch + --offline avoids re-downloading on every code change.

ARG NODE_VERSION=20.17.0
ARG ALPINE_VERSION=3.20
ARG PNPM_VERSION=9.12.0

# ─── deps ──────────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-alpine${ALPINE_VERSION} AS deps
RUN apk add --no-cache python3 make g++ libc6-compat
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g corepack@latest && corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/gateway/package.json apps/gateway/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm fetch
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline \
    --filter @vngpu/gateway... --filter @vngpu/db... --filter @vngpu/shared...

# ─── dev (for docker-compose) ──────────────────────────────────────────────
FROM deps AS dev
COPY apps/gateway apps/gateway
COPY packages packages
EXPOSE 8080
CMD ["pnpm", "--filter", "@vngpu/gateway", "dev"]

# ─── build ─────────────────────────────────────────────────────────────────
FROM deps AS build
COPY apps/gateway apps/gateway
COPY packages packages
COPY tsconfig.base.json ./
RUN pnpm --filter @vngpu/gateway... build

# ─── prod runtime ──────────────────────────────────────────────────────────
FROM gcr.io/distroless/nodejs20-debian12:nonroot AS prod
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /app/apps/gateway/dist apps/gateway/dist
COPY --from=build --chown=nonroot:nonroot /app/apps/gateway/package.json apps/gateway/
COPY --from=build --chown=nonroot:nonroot /app/packages packages
COPY --from=build --chown=nonroot:nonroot /app/node_modules node_modules
COPY --from=build --chown=nonroot:nonroot /app/apps/gateway/node_modules apps/gateway/node_modules
ENV NODE_ENV=production
USER nonroot
EXPOSE 8080
ENTRYPOINT ["/nodejs/bin/node", "apps/gateway/dist/index.js"]
