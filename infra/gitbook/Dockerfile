# Katalyst docs service (SPE-47641): build the GitBook content
# tree with HonKit and serve the static output with Caddy.
# Build context is the repo root (see docker-compose.yml); the
# root .dockerignore keeps node_modules/dist/.git out of it.
#
# HonKit comes from the committed pnpm lockfile (the same tree
# CI verifies), never a fresh registry resolution: the build
# installs the @swcstudio/docs workspace filter with
# --frozen-lockfile and runs its build script. (Review F-2 on
# PR #33: a global npm install resolved transitive ranges fresh
# at image time and bypassed the lockfile.)
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @swcstudio/docs
# The book tree shares docs/ with repo documents that are not
# part of the published site; strip them from the build copy so
# the service publishes exactly the book.
RUN rm -f docs/DECISIONS.md docs/FULL-STACK-INVENTORY.md \
      docs/DOCS-MANIFEST.md docs/docs-manifest.json
RUN pnpm --filter @swcstudio/docs build

FROM caddy:2-alpine
COPY --from=build /repo/docs/dist /srv
COPY infra/gitbook/Caddyfile /etc/caddy/Caddyfile
