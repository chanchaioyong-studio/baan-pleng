# บ้านเพลง (Yong Jam) — โหมดออนไลน์
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server.js config.json ./
COPY src ./src
COPY public ./public
ENV NODE_ENV=production PUBLIC_MODE=1 PORT=3000 DATA_DIR=/app/data
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1
CMD ["node", "server.js"]
