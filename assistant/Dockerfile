FROM node:24-bookworm-slim
WORKDIR /app/assistant/api
COPY api/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY api/*.mjs ./
COPY knowledge/index.mjs knowledge/refresh.mjs ../knowledge/
RUN mkdir /state && chown node:node /state
USER node
EXPOSE 8793
CMD ["node","server.mjs"]
