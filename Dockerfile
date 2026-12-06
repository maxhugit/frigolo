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
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates chromium xdotool xvfb \
    && apt-get clean \
    && find /var/lib/apt/lists -mindepth 1 -delete
COPY codex-cli/package*.json /opt/frigolo-codex/
ENV PATH="/opt/frigolo-codex/node_modules/.bin:${PATH}"
RUN install -d -o node -g node -m 0700 /app/data /app/codex /app/auchan \
    && npm ci --prefix /opt/frigolo-codex --omit=dev --no-audit --no-fund \
    && codex --version
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/node_modules/playwright-core ./node_modules/playwright-core
COPY --chown=node:node scripts/auchan-login.mjs ./scripts/auchan-login.mjs
ARG FRIGOLO_REVISION
ENV FRIGOLO_REVISION=${FRIGOLO_REVISION}
USER node
EXPOSE 3000
CMD ["node", "server.js"]
