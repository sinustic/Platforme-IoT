# Objets LoRaWAN gérés depuis SinusIoT

Dans un espace [raccordé au réseau LoRaWAN](serveurs-reseau.md), un objet se crée en une seule saisie : SinusIoT le crée dans l'application ChirpStack de l'espace, avec sa clé OTAA, puis l'enregistre chez lui. Il n'est plus nécessaire d'ouvrir ChirpStack.

## Créer un objet

`POST /tenants/:tenantId/devices` (opérateur de l'espace), avec un bloc `lorawan` :

```json
{
  "name": "Station météo toit",
  "source": "chirpstack",
  "externalId": "A84041000181A0B7",
  "lorawan": {
    "deviceProfileId": "e8255a04-d630-41c3-b2ef-558d7585def6",
    "appKey": "00112233445566778899AABBCCDDEEFF",
    "joinEui": "70B3D57ED0000000"
  }
}
```

- `deviceProfileId` : un profil OTAA de `GET /tenants/:id/network/device-profiles` (global ou du locataire de l'espace).
- `appKey` : 32 caractères hexadécimaux. Elle est transmise au serveur réseau et **jamais conservée par SinusIoT** : l'interface la montre une seule fois, à la création.
- `joinEui` : facultatif (`0000000000000000` par défaut).
- Les identifiants et clés sont enregistrés en minuscules.

Ordre des opérations : objet dans le serveur réseau, puis sa clé, puis l'objet dans SinusIoT. Si une étape échoue, ce qui a été créé dans le serveur réseau est retiré : rien ne reste d'un côté seulement.

Sans bloc `lorawan`, l'objet est seulement déclaré dans SinusIoT, comme avant : il doit déjà exister dans le serveur réseau.

Erreurs : `400` paramètre invalide ou profil non disponible pour l'espace ; `409` espace non raccordé, objet déjà déclaré dans SinusIoT, ou DevEUI déjà présent dans le serveur réseau (l'importer plutôt) ; `502` le serveur réseau a refusé ou n'a pas répondu.

## Modifier, désactiver, supprimer

Pour un objet géré par SinusIoT (`networkManaged: true`) :

- `PATCH /devices/:id` : le nom, `enabled` et `lorawan: { deviceProfileId?, joinEui? }` sont reportés dans le serveur réseau **avant** l'enregistrement dans SinusIoT. Si le serveur refuse, rien ne change.
- `DELETE /devices/:id` : l'objet est aussi supprimé du serveur réseau (sauf si l'espace a été détaché entre-temps).
- `PUT /devices/:id/lorawan/key` `{ appKey }` (opérateur, `204`) : remplace la clé OTAA. L'objet devra rejoindre le réseau avec la nouvelle clé.

Un objet simplement déclaré (`networkManaged: false`) n'est jamais modifié dans le serveur réseau ; `lorawan` est refusé (`409`).

## État dans le serveur réseau

`GET /devices/:id/lorawan` (lecteur) : `{ linked, networkServer, managed, present, inSpaceApplication, deviceProfileId, joinEui, disabled, lastSeenAt, activation: { devAddr, fCntUp } | null }`. Ne contient aucune clé.

## Rapprochement et import

| Route | Rôle |
| --- | --- |
| `GET /tenants/:tenantId/lorawan/reconciliation` | administrateur : compare l'application de l'espace et ses objets LoRaWAN dans SinusIoT |
| `POST /tenants/:tenantId/lorawan/import` `{ devEuis: [...] }` | administrateur : déclare dans SinusIoT des objets présents seulement dans le serveur réseau (500 au plus) |

Le rapprochement renvoie `inBoth`, `onlyInNetwork` (objets ignorés par SinusIoT, `importable: false` s'ils sont déjà déclarés dans un autre espace), `onlyInPlatform` (objets dont le serveur réseau ne transmet rien) et `driftCount`. Il ne modifie rien. SinusIoT le refait toutes les heures pour chaque espace raccordé et garde le nombre d'écarts (`link.driftCount`, `link.reconciledAt` dans `GET /tenants/:id/network`).

L'import respecte les quotas d'objets de l'espace et de son parent ; il renvoie `{ imported, skipped: [{ devEui, reason }] }`. Les objets importés sont gérés par SinusIoT ensuite ; leurs clés restent dans le serveur réseau.

## Interface web

- **Objets, Ajouter un objet** : dans un espace raccordé, la case « Créer aussi l'objet dans le serveur réseau » (cochée) fait apparaître le profil, le JoinEUI et l'AppKey, avec un bouton « Générer ».
- **Fiche d'un objet LoRaWAN**, section Réseau LoRaWAN : présence dans le serveur, profil, session (DevAddr, compteur de trames), changement de profil et de clé.
- **Espace, Réseau LoRaWAN** : rapprochement, avec sélection des objets à importer.

## Position estimée par le réseau

`GET /devices/:id/location/estimate?period=24h|7d` (lecteur) estime la position d'un objet LoRaWAN (ChirpStack ou serveur tiers) d'après les passerelles qui l'ont reçu sur la période et dont la position est connue :

```json
{
  "period": "24h",
  "estimate": { "latitude": 6.4705, "longitude": 2.5605, "radiusM": 3244, "method": "weighted-centroid", "gateways": 2 },
  "declared": { "latitude": 6.4969, "longitude": 2.6289 },
  "distanceFromDeclaredM": 8108,
  "gateways": [{ "id": "b827ebfffe000002", "name": "Porto-Novo Ouando", "latitude": 6.5023, "longitude": 2.6036, "rssi": -97.4, "snr": 4.1, "frames": 288, "located": true }]
}
```

Méthode : chaque passerelle donne une distance probable d'après le RSSI moyen (modèle log-distance, 14 dBm émis, exposant 2,7) ; l'estimation est le barycentre des passerelles pondéré par l'inverse du carré de ces distances. Avec une seule passerelle, l'objet est placé sur elle et le rayon est sa portée probable. La précision est de l'ordre du kilomètre en ville : l'estimation sert à retrouver un objet ou à vérifier sa position déclarée. `estimate` vaut `null` sans trame reçue ou sans passerelle placée.

Dans l'interface, la fiche d'un objet LoRaWAN montre la zone probable sur une carte, avec les passerelles et la position déclarée, et un bouton « Utiliser comme position de l'objet » (opérateur).
