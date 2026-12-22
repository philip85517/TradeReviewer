FROM node:26.0.0-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run assets:ocr
RUN npm run build

FROM node:26.0.0-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV WRANGLER_LOG_PATH=.wrangler/wrangler.log

ARG DEBIAN_MIRROR=mirrors.aliyun.com

RUN set -eu; \
  case "$DEBIAN_MIRROR" in \
    *[!A-Za-z0-9.-]*|"") echo "DEBIAN_MIRROR must be a hostname" >&2; exit 1 ;; \
  esac; \
  sed -i "s|http://deb.debian.org/debian-security|http://${DEBIAN_MIRROR}/debian-security|g; s|http://deb.debian.org/debian|http://${DEBIAN_MIRROR}/debian|g" /etc/apt/sources.list.d/debian.sources; \
  apt-get -o Acquire::Retries=5 update \
  && apt-get install --no-install-recommends --yes procps sqlite3 \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app /app

EXPOSE 3000

CMD ["node", "scripts/start-local.mjs", "--hostname", "0.0.0.0", "--port", "3000"]
