# API d'ingestion

Base : `/api/v1`. Les réponses d'ingestion renvoient `202 Accepted` avec le message normalisé. Une charge invalide renvoie `400` avec la raison.

> Le stockage des messages arrive à l'étape suivante : pour l'instant l'API valide et normalise.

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
