# Supervision du réseau

Base : `/api/v1`. Ces routes sont réservées aux **opérateurs de la plateforme** (super-administrateurs) : un compte d'un locataire, même administrateur, reçoit 403. Elles décrivent le réseau LoRaWAN lui-même, pas les objets d'un locataire.

## D'où viennent les données

| Donnée | Source |
| --- | --- |
| Liste des passerelles, nom, position, dernier signe | API gRPC de ChirpStack, synchronisée chaque minute |
| État (en ligne, hors ligne, jamais vue) et pannes | Calculés par SinusIoT à partir du dernier signe |
| Trafic (trames reçues et émises par heure ou par jour) | Métriques de ChirpStack, toutes les trames de la passerelle. Sans ChirpStack, les trames des objets SinusIoT |
| Qualité radio (RSSI, SNR, facteur d'étalement, objets entendus) | Métadonnées des trames stockées par SinusIoT (`uplinks`), donc seulement les objets déclarés dans SinusIoT |

Une passerelle envoie ses statistiques toutes les 30 s. Sans nouvelles depuis `GATEWAY_OFFLINE_AFTER_S` secondes (180 par défaut), elle passe **hors ligne**. Avec la synchronisation chaque minute, une panne est vue en 4 min au plus.

## Pannes et notifications

Le passage hors ligne ouvre un **incident** (début = dernier signe) et prévient l'astreinte réseau par SMS (`NETWORK_ALERT_SMS_TO`) et e-mail (`NETWORK_ALERT_EMAIL_TO`) :

> [SinusIoT] Réseau : passerelle Cotonou Ganhi (0016c001f1500001) hors ligne, dernier signe à 11:42.

Le retour en ligne clôt l'incident et envoie :

> [SinusIoT] Réseau : passerelle Cotonou Ganhi (0016c001f1500001) de nouveau en ligne après 17 min.

Une passerelle découverte déjà hors ligne (première synchronisation) ouvre un incident sans notification. Si ChirpStack ne répond pas, les états restent ceux de la dernière synchronisation et l'erreur est indiquée dans `supervision.lastError` : une coupure de ChirpStack ne déclenche pas de fausses pannes. Une passerelle supprimée dans ChirpStack disparaît de SinusIoT avec ses incidents.

Plusieurs instances de l'API peuvent tourner : un verrou PostgreSQL garantit qu'une seule synchronise à la fois.

## Routes

| Méthode et chemin | Rôle |
| --- | --- |
| `GET /network/gateways` | `supervision` (état de la synchronisation), `summary` (compteurs) et `gateways`, chacune avec ses chiffres des dernières 24 h (`last24h` : trames, objets, RSSI et SNR moyens) |
| `GET /network/gateways/:id` | Une passerelle (EUI, casse indifférente) et ses 20 derniers incidents |
| `GET /network/gateways/:id/traffic?period=24h\|7d\|30d` | Trafic par heure (24 h) ou par jour. `source` vaut `network-server` (ChirpStack) ou `sinusiot` (repli) |
| `GET /network/gateways/:id/radio?period=24h\|7d\|30d` | Centiles 10, 50 et 90 du RSSI et du SNR, répartition des facteurs d'étalement, objets entendus (les moins bien reçus d'abord, 50 au plus) |
| `GET /network/incidents?status=open\|all` | 100 derniers incidents, ou seulement ceux en cours |
| `POST /network/sync` | Synchronisation immédiate, sans attendre la minute suivante |
| `POST /network/gateways` `{ id, name, description?, latitude?, longitude?, altitude? }` | Crée la passerelle dans le serveur réseau par défaut, puis synchronise (`409` si l'EUI existe déjà, `502` si le serveur refuse) |
| `PATCH /network/gateways/:id` | Modifie nom, description, position dans le serveur réseau ; les autres réglages de la passerelle sont gardés |
| `DELETE /network/gateways/:id` | Retire la passerelle du serveur réseau et de la supervision (`204`) |

La couverture radio mesurée sur le terrain par des objets mappeurs (RSSI et SNR par maille, exports CSV et GeoJSON) est décrite dans [carte de couverture](couverture.md).

Les passerelles créées par SinusIoT vont dans un locataire ChirpStack dédié, « Passerelles du réseau (SinusIoT) », créé au premier besoin et mémorisé avec le serveur. Elles sont partagées : elles relaient les trames de tous les espaces. Toutes ces routes sont réservées à l'opérateur de la plateforme.

## Configuration

| Variable | Rôle |
| --- | --- |
| `CHIRPSTACK_API_URL` | Hôte et port de l'API gRPC de ChirpStack (`localhost:8080` en local, `chirpstack:8080` dans Docker, préfixe `https://` pour TLS) |
| `CHIRPSTACK_API_TOKEN` | Clé d'API administrateur de ChirpStack. Créer : `docker compose exec chirpstack chirpstack -c /etc/chirpstack create-api-key --name sinusiot` |
| `GATEWAY_OFFLINE_AFTER_S` | Délai avant « hors ligne », 60 s minimum, 180 par défaut |
| `NETWORK_ALERT_SMS_TO`, `NETWORK_ALERT_EMAIL_TO` | Astreinte réseau, listes séparées par des virgules. Mêmes fournisseurs SMS et SMTP que les alertes |
| `DISPLAY_TIMEZONE` | Fuseau des heures écrites dans les SMS (`Africa/Porto-Novo` par défaut) |

Sans `CHIRPSTACK_API_URL` ou `CHIRPSTACK_API_TOKEN`, la supervision est en pause : l'interface l'indique et affiche les dernières valeurs connues.
