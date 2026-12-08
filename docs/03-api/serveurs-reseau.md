# Serveurs réseau et raccordement LoRaWAN

SinusIoT se raccorde à un ou plusieurs serveurs réseau ChirpStack (par exemple un serveur central et un serveur de laboratoire) et fait correspondre ses espaces aux locataires et applications de ChirpStack. Voir la [note d'architecture](../02-architecture/integration-chirpstack.md).

## Serveurs réseau

Rôle : opérateur de la plateforme.

| Route | Effet |
| --- | --- |
| `GET /network-servers` | liste, serveur par défaut en tête, avec le nombre d'espaces raccordés |
| `POST /network-servers` `{ name, apiUrl, apiToken, isDefault? }` | ajoute un serveur ; la connexion est vérifiée d'abord (`400` si l'adresse ou la clé est refusée). Le premier serveur devient le serveur par défaut |
| `GET /network-servers/:id` | détail |
| `PATCH /network-servers/:id` `{ name?, apiUrl?, apiToken?, isDefault? }` | modifie ; une nouvelle adresse ou clé est vérifiée ; `isDefault: true` change le serveur par défaut |
| `DELETE /network-servers/:id` | retire un serveur sans espace raccordé (`409` sinon) |
| `POST /network-servers/:id/check` | teste la connexion : `{ ok, tenants, error }`, gardé dans `lastCheckAt` et `lastError` |
| `GET /network-servers/:id/device-profiles` | profils d'objets globaux du serveur |

- `apiUrl` : adresse de l'API gRPC de ChirpStack, `hôte:port` (ex. `chirpstack:8080` dans la pile Docker), préfixée de `https://` pour une connexion chiffrée.
- `apiToken` : clé d'API administrateur créée dans ChirpStack. Elle est chiffrée en base (`SECRETS_KEY`) et n'est jamais renvoyée : l'API n'en montre que les 4 derniers caractères (`apiTokenHint`).
- Le serveur par défaut est proposé au raccordement et alimente la [supervision des passerelles](reseau.md).

## Raccordement d'un espace

| Route | Rôle |
| --- | --- |
| `GET /tenants/:id/network` | lecteur de l'espace : `{ linked, isSubtenant, parentLinked, link: { networkServer, externalTenantId, externalApplicationId, driftCount, reconciledAt } }` |
| `PUT /tenants/:id/network` `{ networkServerId? }` | espace principal : opérateur de la plateforme (serveur par défaut si absent). Sous-espace : administrateur du parent, une fois le parent raccordé |
| `DELETE /tenants/:id/network` | opérateur de la plateforme ; détache l'espace et ses sous-espaces dans SinusIoT, sans rien supprimer dans ChirpStack |
| `GET /tenants/:id/network/device-profiles` | opérateur de l'espace : profils utilisables (ceux du locataire ChirpStack et les globaux) |

Raccorder un espace principal crée dans ChirpStack :

- un **locataire** nommé `<nom> (<identifiant court>)`, sans passerelles propres (celles du réseau sont partagées) ;
- une **application** pour l'espace ;
- une **application** pour chacun de ses sous-espaces, dans ce même locataire.

Un sous-espace créé ensuite reçoit son application tout de suite. Si ChirpStack ne répond pas, le sous-espace est créé quand même, non raccordé : `PUT /tenants/:id/network` le raccorde plus tard.

Erreurs : `409` espace déjà raccordé, ou parent non raccordé ; `400` aucun serveur réseau ; `502` ChirpStack a refusé ou n'a pas répondu (message de ChirpStack repris).

## Profils d'objets

Les profils (région, version LoRaWAN, OTAA ou ABP, classe) sont gérés dans ChirpStack. Un profil **global** (créé sans locataire, ChirpStack 4.20 et plus) est proposé à tous les espaces : l'opérateur maintient ainsi un seul catalogue. SinusIoT les lit en direct.

## Interface web

- **Réseau, Serveurs réseau** (opérateur) : ajout avec vérification, test de connexion, choix du serveur par défaut, profils globaux.
- **Espace, Réseau LoRaWAN** : état du raccordement, bouton « Raccorder au réseau » (opérateur), profils disponibles.

Pour créer les objets LoRaWAN depuis SinusIoT, voir [objets LoRaWAN](objets-lorawan.md).
