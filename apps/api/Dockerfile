# syntax=docker/dockerfile:1
# Image de l'API SinusIoT. Contexte de construction : la racine du dépôt.
#   docker build -f apps/api/Dockerfile -t sinusiot-api .

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/message-model/package.json packages/message-model/
COPY apps/api/package.json apps/api/
RUN npm ci -w @sinusiot/api -w @sinusiot/message-model --include-workspace-root --ignore-scripts
COPY packages/message-model packages/message-model
COPY apps/api apps/api
RUN npm run build -w @sinusiot/message-model && npm run build -w @sinusiot/api

# Dépendances d'exécution seulement.
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/message-model/package.json packages/message-model/
COPY apps/api/package.json apps/api/
RUN npm ci -w @sinusiot/api -w @sinusiot/message-model --omit=dev --ignore-scripts \
  && npm cache clean --force

FROM node:24-slim
# OpenSSL : requis par le moteur de migration de Prisma.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/packages/message-model/package.json packages/message-model/
COPY --from=build /app/packages/message-model/dist packages/message-model/dist
WORKDIR /app/apps/api
COPY --from=build /app/apps/api/package.json ./
COPY --from=build /app/apps/api/dist dist
COPY --from=build /app/apps/api/prisma prisma
COPY --from=build /app/apps/api/prisma.config.ts ./
COPY apps/api/docker-entrypoint.sh /usr/local/bin/sinusiot-api
# Le moteur de migration de Prisma est téléchargé à la construction, pas au démarrage.
RUN npx prisma --version >/dev/null && chown -R node:node /app/node_modules/@prisma /app/node_modules/prisma
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["sinusiot-api"]
CMD ["serve"]
