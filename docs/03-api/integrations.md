# Intégrations : documentation, export CSV, webhooks, données ouvertes

## Documentation interactive

L'API se décrit elle-même au format OpenAPI 3, en français :

- **Swagger UI** : `/api/docs` (essayer les routes avec le bouton « Authorize », jeton ou clé API) ;
- **contrat OpenAPI** : `/api/docs/openapi.json`, pour générer un client (openapi-generator, Postman, Insomnia…).

Une application s'identifie avec une **clé API** du locataire (`X-API-Key: siot_...`), créée par un administrateur. Elle lit les objets, les mesures et les alertes, et peut envoyer des mesures directes.

Exemple : dernières valeurs d'un objet.

```bash
curl -H "X-API-Key: siot_..." https://iot.exemple.bj/api/v1/devices/<id>/measurements/latest
```

## Export CSV

| Route | Contenu | Rôle |
| --- | --- | --- |
| `GET /devices/:id/measurements/export.csv` | Mesures d'un objet | lecteur |
| `GET /tenants/:id/measurements/export.csv` | Mesures de tous les objets du locataire | lecteur |

Paramètres : `from` (inclus, défaut : 30 jours avant `to`), `to` (exclu, défaut : maintenant), `name` (une grandeur), `sep`. Un an au plus par requête. Colonnes : `time, device_id, device_name, external_id, name, value`, une ligne par valeur, triées par date.

- `sep=comma` (défaut) : CSV standard, virgule et point décimal, pour les scripts et les outils de données.
- `sep=semicolon` : pour Excel en français, point-virgule, virgule décimale, en-tête UTF-8 (BOM).

Les textes qui commencent par `=`, `+`, `-` ou `@` sont précédés d'une apostrophe, pour qu'un tableur ne les exécute pas comme des formules. L'export est envoyé au fil de l'eau : il ne sature pas la mémoire du serveur, même sur un an.

## Webhooks

Un webhook envoie, en quelques secondes, chaque mesure reçue ou chaque alerte vers le site ou l'application du client.

| Méthode et chemin | Rôle |
| --- | --- |
| `GET /tenants/:id/webhooks` | opérateur |
| `POST /tenants/:id/webhooks` `{ name, url, events, deviceId? }` | administrateur. La réponse contient `secret`, affiché une seule fois |
| `PATCH /webhooks/:id` (nom, adresse, événements, objet, `enabled`) | administrateur |
| `DELETE /webhooks/:id` | administrateur |
| `POST /webhooks/:id/rotate-secret` | administrateur |
| `POST /webhooks/:id/test` (envoie `webhook.test`) | opérateur |
| `GET /webhooks/:id/deliveries` (50 derniers envois) | opérateur |
| `POST /webhooks/:id/deliveries/:deliveryId/retry` | opérateur |

`events` : `measurement` (chaque message stocké, sans les doublons) et/ou `alert` (ouverture et fin des alertes). `deviceId` limite à un objet. Les clés API ne gèrent pas les webhooks : il faut un compte utilisateur.

### Ce que reçoit le client

Un `POST` JSON :

```json
{
  "id": "6f1c…",
  "event": "measurement.received",
  "createdAt": "2026-12-07T08:00:01.120Z",
  "tenantId": "52f1…",
  "data": {
    "device": { "id": "…", "name": "Chambre froide", "externalId": "a84041000181c2e1", "source": "chirpstack" },
    "messageId": "…",
    "observedAt": "2026-12-07T08:00:00.000Z",
    "receivedAt": "2026-12-07T08:00:00.950Z",
    "measurements": { "temperature": 4.6, "door_open": false }
  }
}
```

Événements : `measurement.received`, `alert.opened`, `alert.resolved` (`data.alert` : id, gravité, valeur, message, dates ; `data.rule` : id, nom, type) et `webhook.test`.

En-têtes : `X-SinusIoT-Event`, `X-SinusIoT-Delivery` (identifiant de l'envoi, identique entre les tentatives : à utiliser pour ignorer un doublon), `X-SinusIoT-Timestamp` (secondes Unix) et `X-SinusIoT-Signature: sha256=<hex>`.

### Vérifier la signature

La signature est le HMAC-SHA256, avec le secret du webhook, de `<X-SinusIoT-Timestamp>.<corps brut>`. Refusez un envoi dont la signature ne correspond pas ou dont l'horodatage a plus de 5 minutes.

Node.js :

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verifier(secret, horodatage, corpsBrut, signature) {
  const attendu = 'sha256=' + createHmac('sha256', secret).update(`${horodatage}.${corpsBrut}`).digest('hex')
  const recente = Math.abs(Date.now() / 1000 - Number(horodatage)) < 300
  return recente && attendu.length === signature.length && timingSafeEqual(Buffer.from(attendu), Buffer.from(signature))
}
```

PHP :

```php
$attendu = 'sha256=' . hash_hmac('sha256', $_SERVER['HTTP_X_SINUSIOT_TIMESTAMP'] . '.' . file_get_contents('php://input'), $secret);
$ok = hash_equals($attendu, $_SERVER['HTTP_X_SINUSIOT_SIGNATURE']) && abs(time() - (int) $_SERVER['HTTP_X_SINUSIOT_TIMESTAMP']) < 300;
```

### Réponses, reprises et désactivation

Le client répond par un code 2xx en moins de 10 s (traiter ensuite, de façon asynchrone). Sinon l'envoi est retenté après 30 s, 2 min, 10 min, 1 h et 6 h, puis abandonné. Les redirections ne sont pas suivies. Après 10 envois abandonnés d'affilée, le webhook est désactivé ; un administrateur le réactive après avoir corrigé l'adresse. Le journal des envois est gardé 30 jours.

Les envois sont stockés en base avant d'être expédiés : un redémarrage de l'API ne les perd pas, et plusieurs instances se répartissent la file sans doublon.

### Sécurité des adresses

En production (`NODE_ENV=production`), l'adresse doit être en `https://` et pointer vers Internet : les adresses internes (127.0.0.0/8, 10.0.0.0/8, 192.168.0.0/16, 169.254.0.0/16…) sont refusées, à l'enregistrement et avant chaque envoi. Pour une installation sur réseau privé : `WEBHOOK_ALLOW_HTTP=true`, `WEBHOOK_ALLOW_PRIVATE=true`.

## Données ouvertes

Un administrateur du locataire publie un objet (`PATCH /devices/:id { "isPublic": true }`, ou case « Publier les mesures » sur la fiche objet). Ses mesures deviennent lisibles sans authentification :

| Route | Contenu |
| --- | --- |
| `GET /open/devices` | Catalogue : objets publics, producteur (nom du locataire), position, licence |
| `GET /open/devices/:id` | Un objet et ses dernières valeurs |
| `GET /open/devices/:id/series?name=&from=&to=` | Série agrégée d'une grandeur |
| `GET /open/devices/:id/export.csv` | Mesures en CSV (mêmes paramètres que l'export authentifié) |

L'identifiant technique (DevEUI, IMEI) et les objets non publiés restent privés. La licence vient de `OPEN_DATA_LICENSE` et `OPEN_DATA_LICENSE_URL` (CC BY 4.0 par défaut).
