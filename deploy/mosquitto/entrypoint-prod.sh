#!/bin/sh
# Démarrage du broker en production : reprend le certificat HTTPS que Caddy a obtenu
# pour SINUSIOT_DOMAIN et ouvre le port MQTT chiffré 8883. Sans certificat (premier
# démarrage), le broker tourne sans 8883 ; un redémarrage ultérieur l'ajoute.
# Le renouvellement est pris en compte au redémarrage hebdomadaire (voir deploiement.md).
set -eu
CONF=/tmp/mosquitto.conf
cp /mosquitto/config/mosquitto.prod.conf "$CONF"

crt=$(find /caddy-data/caddy/certificates -name "${SINUSIOT_DOMAIN}.crt" 2>/dev/null | head -n 1 || true)
if [ -n "$crt" ]; then
  mkdir -p /mosquitto/certs
  cp "$crt" /mosquitto/certs/server.crt
  cp "${crt%.crt}.key" /mosquitto/certs/server.key
  chown -R 1883:1883 /mosquitto/certs
  chmod 600 /mosquitto/certs/server.key
  printf '\nlistener 8883\ncertfile /mosquitto/certs/server.crt\nkeyfile /mosquitto/certs/server.key\n' >> "$CONF"
  echo "MQTT TLS (8883) avec le certificat de ${SINUSIOT_DOMAIN}"
else
  echo "Pas encore de certificat pour ${SINUSIOT_DOMAIN} : 8883 fermé jusqu'au prochain redémarrage"
fi
chown 1883:1883 "$CONF"
[ -d /mosquitto/data ] && chown -R 1883:1883 /mosquitto/data
exec /usr/sbin/mosquitto -c "$CONF"
