# syntax=docker/dockerfile:1
# Interface web SinusIoT servie par Caddy, qui fait aussi proxy HTTPS de l'API,
# de ChirpStack et du MQTT sur WebSocket (deploy/caddy/Caddyfile).
# Contexte de construction : la racine du dépôt.
#   docker build -f apps/web/Dockerfile -t sinusiot-web .

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci -w @sinusiot/web --ignore-scripts
COPY apps/web apps/web
RUN npm run build -w @sinusiot/web

FROM caddy:2-alpine
COPY --from=build /app/apps/web/dist /srv
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
