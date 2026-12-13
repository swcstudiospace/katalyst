# Katalyst docs service (SPE-47641): build the GitBook content
# tree with HonKit and serve the static output with Caddy.
# Build context is the repo root (see docker-compose.yml).
FROM node:24-slim AS build
RUN npm install --global honkit@8.1.0
WORKDIR /book
COPY docs/ ./
# The book tree shares docs/ with repo documents and build
# artefacts that are not part of the published site; strip them
# from the build copy so the service publishes exactly the book.
RUN rm -rf node_modules dist .turbo \
      DECISIONS.md FULL-STACK-INVENTORY.md DOCS-MANIFEST.md \
      docs-manifest.json package.json
RUN honkit build . /out

FROM caddy:2-alpine
COPY --from=build /out /srv
COPY infra/gitbook/Caddyfile /etc/caddy/Caddyfile
