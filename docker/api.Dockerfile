# syntax=docker/dockerfile:1.7
# Express API + worker + migrate/seed (same image, different command). Build context = repository root.
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/property-api/package.json apps/property-api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci -w apps/property-api
COPY apps/property-api apps/property-api
RUN npm run build -w apps/property-api

FROM node:${NODE_VERSION}-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/property-api/package.json apps/property-api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci -w apps/property-api --omit=dev

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production STORAGE_DIR=/data/storage
WORKDIR /app/apps/property-api
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=build /app/apps/property-api/dist ./dist
COPY apps/property-api/package.json ./
COPY database/migrations /app/database/migrations
# Writable only where it must be: uploaded documents. Everything else can run on a read-only root filesystem.
RUN mkdir -p /data/storage && chown -R node:node /data
# The running service only needs `node`. Drop the package managers bundled with the base image (and their vulnerable dependencies).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
USER 1000:1000
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:4000/ready"]
CMD ["node", "dist/server.js"]
