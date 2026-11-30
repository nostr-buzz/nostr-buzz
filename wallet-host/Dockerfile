FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4 AS base
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --include=dev --include=optional --no-audit --no-fund
COPY scripts/build-spark-host.mjs ./scripts/
COPY src/lib/wallet/ ./src/lib/wallet/
RUN node scripts/build-spark-host.mjs && npm prune --omit=dev --include=optional --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist-wallet-host ./dist-wallet-host
COPY wallet-host/accounts.mjs wallet-host/history.mjs wallet-host/http.mjs wallet-host/journal.mjs wallet-host/server.mjs \
     wallet-host/supervisor.mjs wallet-host/vault.mjs wallet-host/worker.mjs ./wallet-host/
USER node
RUN node --check wallet-host/server.mjs && node --check wallet-host/worker.mjs \
    && node --input-type=module -e "await import('./dist-wallet-host/index.mjs')"
EXPOSE 8788
CMD ["node", "wallet-host/server.mjs"]
