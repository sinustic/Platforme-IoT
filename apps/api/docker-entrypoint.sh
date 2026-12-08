#!/bin/sh
# Point d'entrée du conteneur de l'API.
#   serve (défaut)        applique les migrations puis lance l'API
#   migrate               applique les migrations seulement
#   admin <email> <nom>   crée un opérateur de la plateforme (SINUSIOT_ADMIN_PASSWORD)
set -e
cmd=${1:-serve}
[ $# -gt 0 ] && shift
case "$cmd" in
  serve)
    npx prisma migrate deploy
    exec node dist/main.js
    ;;
  migrate)
    exec npx prisma migrate deploy
    ;;
  admin)
    exec node dist/cli/create-admin.js "$@"
    ;;
  *)
    exec "$cmd" "$@"
    ;;
esac
