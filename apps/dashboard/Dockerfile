# syntax=docker/dockerfile:1.7
ARG NODE_VERSION=20.17.0
ARG PNPM_VERSION=9.12.0

FROM node:${NODE_VERSION}-alpine AS deps
RUN apk add --no-cache python3 make g++ libc6-compat
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g corepack@latest && corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/gateway/package.json apps/gateway/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm fetch
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --filter @vngpu/dashboard...

FROM deps AS dev
COPY apps/dashboard apps/dashboard
COPY packages packages
EXPOSE 3000
CMD ["pnpm", "--filter", "@vngpu/dashboard", "dev"]

FROM deps AS build
COPY apps/dashboard apps/dashboard
COPY packages packages
RUN pnpm --filter @vngpu/dashboard build

FROM node:${NODE_VERSION}-alpine AS prod
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=build /app/apps/dashboard/.next/standalone ./
COPY --from=build /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=build /app/apps/dashboard/public ./apps/dashboard/public
USER nextjs
EXPOSE 3000
CMD ["node", "apps/dashboard/server.js"]
