FROM node:22-alpine
WORKDIR /app
# For the pictures of shared links (card-image.js).
RUN apk add --no-cache rsvg-convert font-noto-emoji font-noto font-noto-arabic font-noto-hebrew font-noto-thai font-noto-devanagari font-noto-cjk && fc-cache -f
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js web-push-delivery.js declarative-push.js spark-invoices.js received-messages.js supporters.js supporter-badge.js zap-delivery.js dm-reads.js social-push.js reminders.js games.js network.js spark-proof.js invites.js live.js metrics.js share-cards.js card-image.js link-sites.js webxdc.js forget-preview.js apns.js fcm.js ./
COPY rules ./rules
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "server.js"]
