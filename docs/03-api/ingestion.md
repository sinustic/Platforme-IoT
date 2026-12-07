# API d'ingestion

Base : `/api/v1`. Les réponses d'ingestion renvoient `202 Accepted` avec le message normalisé et le résultat du stockage. Une charge invalide renvoie `400` avec la raison.

Un message n'est stocké que si l'objet est enregistré (`source` + `externalId`) et actif :

| `result` | Signification |
| --- | --- |
| `{ "stored": true, "measurements": 5, "duplicate": false }` | Mesures enregistrées |
| `{ "stored": true, "measurements": 0, "duplicate": true }` | Message déjà reçu (même `id`), rien d'ajouté |
| `{ "stored": false, "reason": "unknown_device" }` | Objet non enregistré : il apparaît dans `GET /unknown-devices` |
| `{ "stored": false, "reason": "device_disabled" }` | Objet désactivé |

## `GET /health`

```json
{ "status": "ok", "service": "sinusiot-api", "version": "0.1.0" }
```

## `POST /ingest/chirpstack?event=up`

Intégration HTTP de ChirpStack v4 (encodage JSON). Les événements autres que `up` sont acceptés et ignorés (`accepted: false`). Dans ChirpStack : *Application > Integrations > HTTP*, URL `http://<api>:3000/api/v1/ingest/chirpstack`, encodage JSON.

## `POST /ingest/direct`

Envoi direct sans serveur réseau : objets cellulaires, passerelles industrielles, scripts.

```json
{
  "deviceId": "nexus-0042",
  "timestamp": "2027-01-15T08:00:00Z",
  "messageId": "optionnel, pour éliminer les doublons",
  "measurements": { "water_level": 2.85, "battery": { "voltage": 3.6 } }
}
```

`deviceId` : 1 à 128 caractères parmi lettres, chiffres, `.` `_` `:` `-`. Les mesures imbriquées sont aplaties (`battery.voltage`). Les tableaux et valeurs nulles sont ignorés.

## MQTT

Si `MQTT_URL` est défini, l'API s'abonne (abonnements partagés `$share/sinusiot/…`, QoS 1) à :

| Topic | Contenu |
| --- | --- |
| `application/+/device/+/event/up` | Événements « up » de l'intégration MQTT de ChirpStack (JSON) |
| `sinusiot/up/{deviceId}` | Envoi direct : même JSON que `POST /ingest/direct`, `deviceId` facultatif |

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

| Méthode et chemin | Rôle |
| --- | --- |
| `POST /tenants` | Créer un locataire `{ slug, name }` |
| `GET /tenants`, `GET /tenants/:id` | Lister, consulter (avec le nombre d'objets et de projets) |
| `POST /tenants/:tenantId/devices` | Enregistrer un objet `{ name, source: "chirpstack" \| "direct", externalId, projectId?, profileId? }` |
| `GET /tenants/:tenantId/devices` | Objets d'un locataire |
| `GET /devices/:id`, `PATCH /devices/:id`, `DELETE /devices/:id` | Consulter, renommer ou (dés)activer `{ name?, enabled? }`, supprimer |
| `GET /unknown-devices` | Objets qui ont émis sans être enregistrés |
| `GET /devices/:id/measurements?name=&from=&to=&limit=` | Mesures, les plus récentes d'abord (`limit` ≤ 5000, 500 par défaut) |
| `GET /devices/:id/measurements/latest` | Dernière valeur de chaque grandeur |

Pour ChirpStack, `externalId` est le DevEUI (16 caractères hexadécimaux, stocké en minuscules).

> Ces routes ne sont pas encore protégées : l'authentification et l'isolement par locataire arrivent au jalon 2. Ne pas exposer l'API sur Internet avant.
