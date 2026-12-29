FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base

# Node 26 images no longer guarantee a bundled Yarn; pin the project's package manager.
RUN npm install -g yarn@1.22.22

# Create the app directory as the non-root runtime user.
RUN mkdir -p /usr/src/zim-tourism-app && chown node:node /usr/src/zim-tourism-app

WORKDIR /usr/src/zim-tourism-app

COPY --chown=node:node package.json yarn.lock ./
# patch-package runs in postinstall, so the patches must exist before install.
COPY --chown=node:node patches ./patches

# Build/test stage: full dependencies, including Jest and ESLint.
FROM base AS build
USER node
ENV HUSKY=0
RUN yarn install --frozen-lockfile
COPY --chown=node:node . .

# Production dependency tree only; scripts are skipped and the patch is copied
# from the build stage below.
FROM base AS production-deps
USER node
ENV HUSKY=0
RUN yarn install --frozen-lockfile --production --ignore-scripts

# Runtime image: no npm/Yarn, no caches, no devDependencies.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime
# MongoDB Database Tools (mongodump/mongorestore) are needed by the backup and
# restore scripts that run inside the worker/backup ECS task.
RUN set -eux; \
    ALPINE_VERSION="$(cut -d. -f1,2 /etc/alpine-release)"; \
    grep -q '/community' /etc/apk/repositories || echo "https://dl-cdn.alpinelinux.org/alpine/v${ALPINE_VERSION}/community" >> /etc/apk/repositories; \
    apk add --no-cache mongodb-tools; \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

RUN mkdir -p /usr/src/zim-tourism-app && chown node:node /usr/src/zim-tourism-app

WORKDIR /usr/src/zim-tourism-app

COPY --from=production-deps --chown=node:node /usr/src/zim-tourism-app/node_modules ./node_modules
# buffer-equal-constant-time is patched in the build stage for Node compatibility.
COPY --from=build --chown=node:node /usr/src/zim-tourism-app/node_modules/buffer-equal-constant-time/index.js ./node_modules/buffer-equal-constant-time/index.js

COPY --chown=node:node . .

ENV NODE_ENV=production

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -q -O - "http://127.0.0.1:${PORT:-3000}/health" >/dev/null || exit 1

CMD ["node", "src/index.js"]
