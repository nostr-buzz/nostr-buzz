FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /state && chown 10001:10001 /state
COPY broker.ts meetings.ts ./
USER 10001:10001
CMD ["node", "--disable-warning=ExperimentalWarning", "broker.ts"]
