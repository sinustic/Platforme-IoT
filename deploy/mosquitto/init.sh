#!/bin/sh
# Crée ou met à jour les comptes MQTT de la pile (idempotent).
# Lancé par le service mqtt-init de docker-compose après le démarrage du broker.
set -eu

ctrl() {
  mosquitto_ctrl -h "${MQTT_HOST:-mosquitto}" -u admin -P "$MQTT_ADMIN_PASSWORD" dynsec "$@"
}

# Attendre que le broker accepte le compte admin.
i=0
until ctrl getDefaultACLAccess publishClientSend >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 30 ] && { echo "broker injoignable"; exit 1; }
  sleep 1
done

# Rôle : créé s'il manque, puis ACL ajoutées (une ACL déjà présente est ignorée).
role() {
  ctrl createRole "$1" >/dev/null 2>&1 || true
}
acl() {
  ctrl addRoleACL "$1" "$2" "$3" allow 10 >/dev/null 2>&1 || true
}
# Compte : créé s'il manque, mot de passe resynchronisé, rôle attribué.
client() {
  ctrl createClient "$1" -p "$2" >/dev/null 2>&1 || ctrl setClientPassword "$1" "$2" >/dev/null
  ctrl addClientRole "$1" "$3" 10 >/dev/null 2>&1 || true
}

# ChirpStack : trafic des passerelles et intégration MQTT des applications.
role chirpstack
# ChirpStack s'abonne en partagé ($share/chirpstack/...).
for t in 'eu868/gateway/#' 'application/#'; do
  acl chirpstack publishClientSend "$t"
  acl chirpstack subscribePattern "$t"
  acl chirpstack subscribePattern "\$share/chirpstack/$t"
done

# Ponts de passerelles (Basics Station, UDP).
role gateway-bridge
acl gateway-bridge publishClientSend 'eu868/gateway/#'
acl gateway-bridge subscribePattern 'eu868/gateway/#'

# API SinusIoT : lit les événements ; administre les comptes des locataires
# grâce au rôle dynsec-admin fourni par le plugin.
role sinusiot-api
# Abonnements partagés ($share/sinusiot/...) : plusieurs instances de l'API se répartissent les messages.
for t in 'application/+/device/+/event/up' 'eu868/gateway/#' 'sinusiot/+/up/+' \
  'application/+/device/+/event/txack' 'application/+/device/+/event/ack' \
  'application/+/device/+/event/log' 'sinusiot/+/ack/+'; do
  acl sinusiot-api subscribePattern "$t"
  acl sinusiot-api subscribePattern "\$share/sinusiot/$t"
done
# Ordres vers les objets en envoi direct.
acl sinusiot-api publishClientSend 'sinusiot/+/down/+'

client chirpstack "$MQTT_CHIRPSTACK_PASSWORD" chirpstack
client gateway-bridge "$MQTT_GATEWAY_BRIDGE_PASSWORD" gateway-bridge
client sinusiot-api "$MQTT_API_PASSWORD" sinusiot-api
ctrl addClientRole sinusiot-api dynsec-admin 10 >/dev/null 2>&1 || true

# Compte de démonstration créé par défaut par le plugin : accès à tout, on le retire.
ctrl deleteClient democlient >/dev/null 2>&1 || true

echo "comptes MQTT à jour"
