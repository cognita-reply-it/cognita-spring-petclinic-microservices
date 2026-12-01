# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY scripts/build.mjs scripts/
COPY server server
COPY data/genai data/genai
COPY web web
RUN npm run build && npm prune --omit=dev --ignore-scripts --offline

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NODE_OPTIONS=--import=./dist/server/tracing.mjs
COPY LICENSE NOTICE ./
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
USER node
CMD ["node", "dist/server/gateway-entry.mjs"]

FROM runtime AS clinical
USER root
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk-headless libhsqldb-java && rm -rf /var/lib/apt/lists/*
USER node
CMD ["node", "dist/server/customers-entry.mjs"]
