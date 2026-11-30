# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
COPY web/package.json web/package.json
# Prime the BuildKit cache with the immutable archives selected by the lockfile.
RUN --mount=type=cache,target=/root/.npm \
    node -e "for(const p of Object.values(require('./package-lock.json').packages)) if(p.resolved?.startsWith('https:')) console.log(p.resolved)" \
    | xargs -n 16 npm cache add --ignore-scripts \
    && npm ci --offline --ignore-scripts --no-audit

FROM deps AS production-deps
RUN --mount=type=cache,target=/root/.npm npm prune --omit=dev --offline --ignore-scripts --no-audit

FROM deps AS backend-build
COPY tsconfig.json ./
COPY services ./services
RUN npm run build:services

FROM deps AS web-build
ENV NEXT_TELEMETRY_DISABLED=1
COPY design-system/tokens.css ./design-system/tokens.css
COPY web ./web
RUN npm run build:web

FROM node:24-bookworm-slim AS backend
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=backend-build /app/dist ./dist
USER node
ENTRYPOINT ["node","dist/services/main.js"]

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=web-build --chown=node:node /app/web/.next ./web/.next
COPY --from=web-build /app/web/public ./web/public
COPY --from=web-build /app/web/package.json ./web/package.json
COPY --from=web-build /app/web/next.config.* ./web/
COPY --from=production-deps /app/node_modules ./node_modules
USER node
CMD ["node","node_modules/next/dist/bin/next","start","web","-H","0.0.0.0","-p","3000"]
