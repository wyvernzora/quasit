# check=skip=SecretsUsedInArgOrEnv
# The server as a container image. See packages/server/README.md, "Run in a container".
# The check above is skipped because QUASIT_AUTH_PATH holds a path, not a secret.

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /src
COPY . .
# pnpm-workspace.yaml sets ignoreScripts, and the flag repeats it: no dependency lifecycle script runs.
RUN corepack pnpm install --frozen-lockfile --ignore-scripts
RUN corepack pnpm exec tsc -b packages/server
# The web page is bundled, so the server package carries only its built files, not React or CodeMirror.
RUN corepack pnpm --filter @quasit/web exec vite build
# Copy the server with its built workspace packages and only their production dependencies to /app.
# Deploy copies workspace packages only when they are injected, which this flag sets for the deploy
# alone; the versions still come from the frozen lockfile.
RUN corepack pnpm --config.inject-workspace-packages=true --filter @quasit/server \
      deploy --prod --frozen-lockfile --ignore-scripts /app

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS git
RUN apt-get update \
  && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/*

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
# Nothing installs packages at run time, so the package managers that the base image ships go.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && mkdir /workspace /credentials \
  && chown node:node /credentials \
  && chmod 700 /credentials
# With --ref the server reads its workspace repository through git, which needs only the executable: rev-parse,
# ls-tree, cat-file, merge-base and rev-list are built into it, and so are what --publish writes with: config,
# hash-object, read-tree, update-index, write-tree, commit-tree, check-ref-format, symbolic-ref, update-ref and
# for-each-ref.
# The package is not installed, because it adds about 33 MB
# compressed against about 2 MB for the binary and brings the helpers that fetch from a remote, which the server must
# never contact. The binary's shared libraries, libpcre2-8, libz and libc, are in the base image already, and the
# version check fails the build if one goes missing.
COPY --from=git /usr/bin/git /usr/bin/git
RUN git --version
COPY --from=build /app /app
ENV NODE_ENV=production
ENV QUASIT_AUTH_PATH=/credentials/auth.json
USER node
# The API on 8081 listens on the container's loopback interface only, so it is not exposed.
EXPOSE 8080
# /healthz answers 503 until start-up has completed, so a probe succeeds only after that.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/dist/main.js"]
CMD ["serve", "--workspace", "/workspace", "--health-port", "8080", "--api-port", "8081"]
