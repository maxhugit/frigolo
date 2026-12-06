FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 FRIGOLO_DATA_DIR=/app/data CODEX_HOME=/app/codex NEXT_TELEMETRY_DISABLED=1
RUN npm install -g @openai/codex@0.174.0 --no-audit --no-fund && codex --version
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
RUN install -d -o node -g node -m 0700 /app/data /app/codex
USER node
EXPOSE 3000
CMD ["node", "server.js"]
