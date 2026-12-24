# Build context is the repository root:  docker build -f dashboard/Dockerfile -t vega-ui .
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contract/package.json packages/contract/
COPY dashboard/package.json dashboard/
COPY brain/package.json brain/
COPY tools/sim/package.json tools/sim/
RUN npm ci --workspace dashboard --include-workspace-root
COPY packages/contract packages/contract
COPY packages/brand packages/brand
COPY dashboard dashboard
RUN npm run build -w dashboard

FROM nginx:1.31.11-alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
COPY dashboard/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY dashboard/docker/40-vega-config.sh /docker-entrypoint.d/40-vega-config.sh
COPY --from=build /repo/dashboard/dist /usr/share/nginx/html
RUN chmod +x /docker-entrypoint.d/40-vega-config.sh
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
