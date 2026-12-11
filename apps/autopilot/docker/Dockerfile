# VCC Autopilot — Linux parity (A5)
FROM node:22-bookworm-slim

WORKDIR /app
RUN corepack enable

# Monorepo subset for runtime
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/signaling/package.json ./packages/signaling/
COPY packages/core/package.json ./packages/core/
COPY apps/autopilot/package.json ./apps/autopilot/

RUN pnpm install --filter @vcc/autopilot... --filter @vcc/signaling... --frozen-lockfile || \
    pnpm install --filter @vcc/autopilot... --filter @vcc/signaling...

# Copy sources only — do not wipe pnpm node_modules under packages/*
COPY packages/signaling/src ./packages/signaling/src
COPY packages/signaling/tsconfig.json ./packages/signaling/tsconfig.json
COPY packages/signaling/scripts ./packages/signaling/scripts
COPY packages/core/src ./packages/core/src
COPY packages/core/tsconfig.json ./packages/core/tsconfig.json
COPY apps/autopilot ./apps/autopilot
COPY apps/showcase/public ./apps/showcase/public

# Build core (ESM) for licence helper import; skip dts
RUN pnpm --filter @vcc/core exec tsup src/index.ts --format esm --clean || true
RUN mkdir -p certs

# Ensure signaling toolchain resolves
RUN pnpm --filter @vcc/signaling exec true

ENV VCC_ENV=production
ENV VCC_SIGNALING_HOST=127.0.0.1
ENV VCC_HTTPS_PORT=8443
ENV VCC_STUN_PORT=3478
ENV VCC_ALLOW_SESSION_LIST=0

EXPOSE 8443/tcp 3478/udp

WORKDIR /app
CMD ["node", "./apps/autopilot/src/index.mjs"]
