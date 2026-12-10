FROM node:26-alpine

# Node 26 images no longer guarantee a bundled Yarn; pin the project's package manager.
RUN npm install -g yarn@1.22.22

RUN mkdir -p /usr/src/zim-tourism-app && chown -R node:node /usr/src/zim-tourism-app

WORKDIR /usr/src/zim-tourism-app

COPY package.json yarn.lock ./

USER node

# The build context intentionally excludes .git, so skip the Husky prepare hook.
ENV HUSKY=0

RUN yarn install --frozen-lockfile

COPY --chown=node:node . .

ENV NODE_ENV=production

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -q -O - "http://127.0.0.1:${PORT:-3000}/health" >/dev/null || exit 1

CMD ["node", "src/index.js"]
