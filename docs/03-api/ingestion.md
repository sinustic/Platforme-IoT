# API d'ingestion

Base : `/api/v1`. Les réponses d'ingestion renvoient `202 Accepted` avec le message normalisé et le résultat du stockage. Une charge invalide renvoie `400` avec la raison.

Un message n'est stocké que si l'objet est enregistré (`source` + `externalId`) et actif :

| `result` | Signification |
| --- | --- |
| `{ "stored": true, "measurements": 5, "duplicate": false }` | Mesures enregistrées |
| `{ "stored": true, "measurements": 0, "duplicate": true }` | Message déjà reçu (même `id`), rien d'ajouté |
| `{ "stored": false, "reason": "unknown_device" }` | Objet non enregistré : il apparaît dans `GET /unknown-devices` |
| `{ "stored": false, "reason": "device_disabled" }` | Objet désactivé |

L'authentification est décrite dans [authentification.md](authentification.md).

## `GET /health`

```json
{ "status": "ok", "service": "sinusiot-api", "version": "0.6.0", "database": "up" }
```

Route publique (supervision).

## `POST /ingest/chirpstack?event=up`

Intégration HTTP de ChirpStack v4 (encodage JSON). Les événements autres que `up` sont acceptés et ignorés (`accepted: false`). Dans ChirpStack : *Application > Integrations > HTTP*, URL `http://<api>:3000/api/v1/ingest/chirpstack`, encodage JSON.

La route est protégée par un jeton partagé : définir `INGEST_CHIRPSTACK_TOKEN` côté API et ajouter dans l'intégration HTTP de ChirpStack l'en-tête `Authorization: Bearer <jeton>`. Sans jeton configuré, la route reste ouverte en développement et refuse tout en production (`NODE_ENV=production`).

## `POST /ingest/direct`

Envoi direct sans serveur réseau : objets cellulaires, passerelles industrielles, scripts. Exige une clé API du locataire de l'objet (en-tête `X-API-Key`). Un objet d'un autre locataire ou inconnu est refusé (`403`), sans révéler s'il existe.

```json
{
  "deviceId": "nexus-0042",
  "timestamp": "2027-01-15T08:00:00Z",
  "messageId": "optionnel, pour éliminer les doublons",
  "measurements": { "water_level": 2.85, "battery": { "voltage": 3.6 } }
}
```

`deviceId` : 1 à 128 caractères parmi lettres, chiffres, `.` `_` `:` `-`. Les mesures imbriquées sont aplaties (`battery.voltage`). Les tableaux et valeurs nulles sont ignorés.

## `POST /ingest/lorawan`

Trames d'un **serveur réseau LoRaWAN tiers** (autre que le ChirpStack de la plateforme : serveur de TP, TTN, passerelle avec serveur intégré), au format standard SinusIoT. Exige une clé API du locataire (`X-API-Key`). L'objet est déclaré dans SinusIoT avec la source `lns` et son DevEUI ; un objet d'un autre locataire ou inconnu est refusé (`403`).

```json
{
  "devEui": "a84041000181c2e1",
  "time": "2027-01-15T08:00:00Z",
  "messageId": "facultatif, identifiant unique de la trame",
  "fCnt": 42,
  "fPort": 2,
  "data": "AQIDBA==",
  "object": { "temperature": 21.5, "battery": { "voltage": 3.6 } },
  "rxInfo": [{ "gatewayId": "0016c001ff10a235", "rssi": -87, "snr": 7.5 }],
  "txInfo": { "frequency": 868100000, "spreadingFactor": 7, "dataRate": 5 }
}
```

| Champ | Obligatoire | Rôle |
| --- | --- | --- |
| `devEui` | oui | 16 caractères hexadécimaux, casse indifférente |
| `object` | `object` ou `data` | Valeurs décodées par le serveur réseau ; aplaties comme pour l'envoi direct |
| `data` | `object` ou `data` | Charge utile brute en base64, conservée telle quelle |
| `time` | non | Instant de réception par le réseau (ISO 8601) ; à défaut, l'instant d'arrivée |
| `messageId` | non | Élimine les doublons. À défaut, `time` + `fCnt` servent de clé : la même trame relayée deux fois n'est stockée qu'une fois |
| `fCnt`, `fPort` | non | Compteur de trames et port applicatif |
| `rxInfo` | non | Passerelles qui ont reçu la trame, avec RSSI (dBm) et SNR (dB) |
| `txInfo` | non | Fréquence (Hz), facteur d'étalement, débit |

La même trame peut être publiée en MQTT sur `sinusiot/{slug}/up/{devEui}` : une charge qui contient `devEui` est lue dans ce format.

## MQTT

Si `MQTT_URL` est défini, l'API se connecte au broker avec le compte `sinusiot-api` et s'abonne (abonnements partagés `$share/sinusiot/…`, QoS 1) à :

| Topic | Contenu |
| --- | --- |
| `application/+/device/+/event/up` | Événements « up » de l'intégration MQTT de ChirpStack (JSON) |
| `sinusiot/{slug}/up/{deviceId}` | Envoi direct d'un locataire : même JSON que `POST /ingest/direct`, `deviceId` facultatif. Une charge avec `devEui` est une trame LoRaWAN au format standard (`POST /ingest/lorawan`) |

Le broker refuse les connexions anonymes. Un objet ou une passerelle publie avec un compte MQTT de son locataire, créé par un admin (`POST /tenants/:id/mqtt-credentials`, voir [authentification.md](authentification.md)). Ce compte ne peut publier que sous le `slug` de son locataire, et l'API ne stocke que les mesures des objets de ce locataire.

```bash
mosquitto_pub -h <broker> -u <username> -P <password> \
  -t sinusiot/mairie-abc/up/nexus-0042 -q 1 \
  -m '{"measurements":{"water_level":2.85}}'
```

Traitement : un message QoS 1 n'est acquitté qu'une fois stocké. Si la base est indisponible, l'API réessaie trois fois (0,5 s, 2 s, 5 s) avant d'abandonner le message et de le journaliser. Un message invalide ou refusé n'est pas réessayé. Les doublons (même `id`, par exemple un message redistribué par le broker) ne sont stockés qu'une fois.

## Format du message normalisé

```json
{
  "id": "chirpstack:3f1e9c2a-7b4d-4e8f-9a21-5c6d7e8f9a0b",
  "device": { "source": "chirpstack", "externalId": "a84041000181c2e1" },
  "observedAt": "2027-01-15T08:00:00.123Z",
  "receivedAt": "2027-01-15T08:00:01.000Z",
  "measurements": [
    { "name": "temperature", "value": 4.6 },
    { "name": "battery.voltage", "value": 3.61 }
  ],
  "rawPayload": "CxkBAgM=",
  "transport": {
    "protocol": "lorawan",
    "devEui": "a84041000181c2e1",
    "fCnt": 42,
    "fPort": 2,
    "dataRate": 5,
    "spreadingFactor": 7,
    "frequencyHz": 868100000,
    "gateways": [{ "gatewayId": "ac1f09fffe0b1c2d", "rssi": -87, "snr": 7.5 }]
  }
}
```

Types complets : [`packages/message-model/src/message.ts`](../../packages/message-model/src/message.ts).

# API de gestion

Toutes ces routes exigent un jeton ou une clé API. La colonne « Accès » donne le rôle minimal sur le locataire concerné.

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `POST /tenants` | Créer un locataire `{ slug, name }` | super-admin |
| `GET /tenants`, `GET /tenants/:id` | Lister les locataires visibles, consulter (avec le nombre d'objets, de projets et de membres) | lecteur |
| `POST /tenants/:tenantId/devices` | Enregistrer un objet `{ name, source: "chirpstack" \| "direct", externalId, projectId?, profileId? }` | opérateur |
| `GET /tenants/:tenantId/devices` | Objets d'un locataire | lecteur |
| `GET /tenants/:tenantId/devices/overview` | Objets avec leurs dernières valeurs (30 derniers jours) et le signal du dernier message (`rssi`, `snr`, `gateways`, `spreadingFactor`) : liste et carte de l'interface | lecteur |
| `GET /devices/:id` | Consulter un objet | lecteur |
| `PATCH /devices/:id` | Renommer, (dés)activer, placer `{ name?, enabled?, latitude?, longitude? }` (`null` efface la position) | opérateur |
| `DELETE /devices/:id` | Supprimer | admin |
| `GET /unknown-devices` | Objets qui ont émis sans être enregistrés | super-admin |
| `GET /devices/:id/measurements?name=&from=&to=&limit=` | Mesures, les plus récentes d'abord (`limit` ≤ 5000, 500 par défaut) | lecteur |
| `GET /devices/:id/measurements/latest` | Dernière valeur de chaque grandeur | lecteur |
| `GET /devices/:id/measurements/series?name=&from=&to=&points=` | Série agrégée d'une grandeur numérique : `avg`, `min`, `max`, `count` par intervalle (TimescaleDB `time_bucket`), environ `points` intervalles (300 par défaut, 1 min minimum) | lecteur |

Les routes des membres et des clés API sont dans [authentification.md](authentification.md), celles des alertes dans [alertes.md](alertes.md).

Pour ChirpStack, `externalId` est le DevEUI (16 caractères hexadécimaux, stocké en minuscules).
