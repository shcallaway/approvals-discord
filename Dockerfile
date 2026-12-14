FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY server.ts ./
COPY api ./api
COPY lib ./lib
COPY scripts ./scripts
RUN bun build server.ts scripts/discord-setup.ts scripts/reconcile.ts --target=bun --outdir=/app/runtime

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY --from=build /app/runtime ./
USER bun
ENV PORT=8080
CMD ["bun", "server.js"]
