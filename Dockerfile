FROM node:24.15.0-bookworm-slim@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d AS node

FROM node AS build
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/runtime/patches packages/runtime/patches
COPY packages/client/package.json packages/client/
COPY packages/protocol/package.json packages/protocol/
COPY packages/runtime/package.json packages/runtime/
COPY packages/worker/package.json packages/worker/
COPY integrations/n8n/package.json integrations/n8n/
RUN corepack pnpm install --frozen-lockfile
COPY . .
RUN corepack pnpm run build && \
    corepack pnpm --config.inject-workspace-packages=true --filter @quasit/worker deploy --prod --offline /worker && \
    corepack pnpm --config.inject-workspace-packages=true --filter n8n-nodes-quasit deploy --prod --offline /extension && \
    grep -F 'const parsed = JSON.parse(json)' /worker/node_modules/.pnpm/@earendil-works+pi-ai@*/node_modules/@earendil-works/pi-ai/dist/utils/json-parse.js

FROM node AS worker
WORKDIR /app
COPY --from=build /worker/ ./
COPY LICENSE build/images/ready.mjs ./
USER node
EXPOSE 7421
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --start-interval=1s CMD ["node", "ready.mjs"]
ENTRYPOINT ["node", "dist/main.js"]

FROM node AS extension
COPY --from=build /extension/ /extension/
COPY LICENSE /extension/
COPY --chmod=755 build/images/install.sh /install.sh
ENTRYPOINT ["/install.sh"]
