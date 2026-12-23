FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY server.ts ./
COPY api ./api
COPY lib ./lib
COPY scripts ./scripts
RUN bun build server.ts scripts/discord-setup.ts scripts/reconcile.ts --target=bun --outdir=/app/runtime

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
WORKDIR /app
COPY --from=build /app/runtime ./
USER bun
ENV PORT=8080
CMD ["bun", "server.js"]
