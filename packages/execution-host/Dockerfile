# Execution host image. Fixture mode does not open a database URL and does not
# start a browser. Live mode reads the URL from the env var named by
# --database-url-env. This image does not contain that URL.
FROM node:22-bookworm-slim

RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .nvmrc ./
COPY packages/typescript-config packages/typescript-config
COPY packages/eslint-config packages/eslint-config
COPY packages/domain packages/domain
COPY packages/rocket-core packages/rocket-core
COPY packages/s2-action packages/s2-action
COPY packages/db packages/db
COPY packages/execution-host packages/execution-host

RUN pnpm install --frozen-lockfile --filter @aicaa/execution-host... \
  && pnpm --filter @aicaa/execution-host build

USER node
WORKDIR /app/packages/execution-host

# 2 slots. The guest this image is meant for has 4 CPUs, 6 GB RAM, and 40 GB disk.
CMD ["node", "dist/cli.js", "--fixture", "--once", "--slots", "2"]
