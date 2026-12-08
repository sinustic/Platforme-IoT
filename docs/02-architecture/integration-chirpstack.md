# Intégration ChirpStack (jalon 9)

Note d'architecture. Statut : jalon réalisé (9a à 9d).

## Ce qui existe déjà

| Fonction | Depuis | Comment |
| --- | --- | --- |
| ChirpStack v4, Gateway Bridge (UDP et Basics Station) en Docker | jalons 0 et 8 | `deploy/docker-compose.yml`, derrière Caddy en production |
| Réception des trames | jalons 0 et 3 | MQTT (`application/+/device/+/event/up`) ou intégration HTTP, converties au [message normalisé](../03-api/ingestion.md) |
| Supervision des passerelles (état, RSSI, SNR, SF, trafic) | jalon 6 | API gRPC de ChirpStack, synchronisation toutes les 60 s ([ADR 0006](adr/0006-supervision-passerelles.md)) |

Aujourd'hui, un objet LoRaWAN se déclare deux fois : dans ChirpStack (DevEUI, clés, profil) puis dans SinusIoT (même DevEUI, espace). Le jalon 9 supprime ce double travail.

## Objectifs

1. **Piloter ChirpStack depuis SinusIoT.** L'administrateur d'un espace crée, modifie et supprime ses objets LoRaWAN (DevEUI, JoinEUI, AppKey, profil) et, pour l'opérateur, les passerelles, depuis l'interface SinusIoT. SinusIoT appelle l'API gRPC de ChirpStack ; ChirpStack reste la référence des clés et des sessions radio.
2. **Faire correspondre les espaces.** Chaque espace principal SinusIoT correspond à un locataire ChirpStack, chaque sous-espace à une application de ce locataire (ou à un locataire, si le sous-espace gère ses propres passerelles). La correspondance est stockée dans SinusIoT et créée à la demande.
3. **Plusieurs serveurs réseau.** SinusIoT se raccorde à plusieurs ChirpStack : un serveur central de production et, par exemple, un serveur de laboratoire pour la formation. Chaque serveur a son adresse, sa clé d'API et ses espaces rattachés.
4. **Format standard pour un serveur réseau tiers.** Un serveur réseau qui n'est pas ChirpStack (TTN, serveur de TP, passerelle autonome) envoie ses trames en HTTP ou en MQTT dans un format documenté, proche du message normalisé, avec sa propre clé ou son compte MQTT.
5. **En option** : mises à jour de micrologiciel par radio (FUOTA), géolocalisation des objets par les passerelles, échange de trafic avec d'autres réseaux (Packet Broker).

## Principes

- **ChirpStack reste remplaçable.** Le pilotage passe par une interface `NetworkServer` (créer un objet, une passerelle, un profil ; lire l'état), comme `GatewaySource` au jalon 6. ChirpStack en est la première implémentation.
- **Une seule saisie.** Un objet créé dans SinusIoT est créé dans ChirpStack dans la même opération ; en cas d'échec côté ChirpStack, rien n'est créé dans SinusIoT.
- **Les clés ne quittent pas ChirpStack.** SinusIoT transmet l'AppKey à la création puis ne la stocke pas et ne la réaffiche pas.
- **Rapprochement.** Une tâche périodique compare les objets des deux côtés et signale les écarts (objet présent dans ChirpStack seulement, ou dans SinusIoT seulement) sans rien supprimer d'elle-même.
- **Droits.** Seuls les administrateurs d'un espace provisionnent ses objets ; seul l'opérateur de la plateforme gère les passerelles et les serveurs réseau.

## Découpage proposé

| Partie | Contenu |
| --- | --- |
| 9a | Modèle `NetworkServer` (plusieurs serveurs), correspondance espaces ↔ locataires et applications ChirpStack, profils d'objets synchronisés |
| 9b | Création, modification et suppression d'objets LoRaWAN depuis l'API et l'interface, rapprochement périodique |
| 9c | Passerelles gérées depuis SinusIoT (opérateur), format standard pour les serveurs réseau tiers |
| 9d (option) | FUOTA, géolocalisation, Packet Broker |

## Choix faits au démarrage (modifiables)

- **Passerelles partagées.** Les locataires ChirpStack des espaces ne gèrent pas de passerelles : celles du réseau, communes, reçoivent les trames de tous. Un sous-espace qui voudrait ses propres passerelles (salle de TP) pourra recevoir plus tard son propre locataire ; la correspondance le permet sans migration.
- **Profils d'objets globaux.** ChirpStack 4.20 accepte des profils sans locataire, utilisables par tous. L'opérateur les maintient une fois pour toute la plateforme ; un espace voit les profils globaux et ceux de son locataire. SinusIoT les lit en direct, sans copie.
- **Import des objets existants** : traité avec le rapprochement (9b).

## Réalisé en 9a

- Table `network_servers` : plusieurs serveurs, un par défaut, clé d'API chiffrée (AES-256-GCM) et vérifiée avant l'enregistrement. Au premier démarrage, `CHIRPSTACK_API_URL` et `CHIRPSTACK_API_TOKEN` créent le serveur par défaut ; ensuite, tout se gère par l'API ou la page Réseau, Serveurs réseau.
- Table `network_links` : un espace principal a son locataire ChirpStack et une application ; chaque sous-espace a une application dans le locataire de son parent. Un sous-espace créé après le raccordement reçoit son application aussitôt ; si le serveur ne répond pas, le sous-espace est créé quand même et se raccorde ensuite.
- Interface `NetworkDriver` (ChirpStack en première implémentation) ; la supervision des passerelles lit le serveur par défaut.
- Détacher un espace ne supprime rien dans ChirpStack.
- API : voir [serveurs réseau](../03-api/serveurs-reseau.md).

## Réalisé en 9b

- Création d'un objet LoRaWAN en une seule saisie (objet, clé OTAA, enregistrement), avec retrait dans ChirpStack si une étape échoue. L'AppKey n'est jamais stockée par SinusIoT.
- Report du nom, de l'activation, du profil et du JoinEUI ; suppression des deux côtés ; remplacement de la clé ; état de l'objet et de sa session.
- Rapprochement (à la demande et toutes les heures) et import des objets déjà présents dans ChirpStack, dans la limite des quotas.
- Seuls les objets créés ou importés par SinusIoT (`network_managed`) sont modifiés dans ChirpStack.
- API : voir [objets LoRaWAN](../03-api/objets-lorawan.md).

## Réalisé en 9c

- Passerelles créées, modifiées et supprimées depuis SinusIoT (opérateur), dans le serveur par défaut. Elles vont dans un locataire ChirpStack dédié, partagé par tous les espaces, créé au premier besoin (`network_servers.gateway_tenant_id`). La modification part de la passerelle existante et garde ses autres réglages.
- Format standard pour les serveurs réseau tiers : `POST /ingest/lorawan` avec une clé API de l'espace, ou MQTT sur le topic de l'espace (charge avec `devEui`). Les objets ont la source `lns` ; doublons éliminés par `messageId` ou `time` + `fCnt`. Voir [ingestion](../03-api/ingestion.md).
- Le format reprend les noms de champs de ChirpStack (`devEui`, `fCnt`, `object`, `rxInfo`, `txInfo`) : un serveur de TP basé sur ChirpStack ou un convertisseur depuis TTN s'écrit en quelques lignes.

## 9d : options

Constats (ChirpStack 4.20, décembre 2026) :

- **Géolocalisation.** L'intégration LoRa Cloud a été retirée de ChirpStack en 4.14, à la fermeture du service par Semtech. ChirpStack transmet pour chaque trame la position, le RSSI, le SNR et, si la passerelle le permet, l'horodatage fin des passerelles : la géolocalisation se fait donc côté application. **Réalisé** : SinusIoT estime la position d'après le RSSI des passerelles placées (barycentre pondéré), sans service externe. Une géolocalisation par différence de temps d'arrivée (TDOA, précision de l'ordre de 100 m) demandera des passerelles à horodatage fin (SX1303 avec GPS) : à envisager quand le réseau en aura au moins trois par zone.
- **FUOTA.** Intégrée à ChirpStack depuis 4.12 (TS003, TS004, TS005), avec une API gRPC `FuotaService` : déploiement par profil d'objet, multicast classe C ou B, fragmentation avec redondance. **Réalisé** : SinusIoT prépare les campagnes (fichier, profil, objets créés depuis SinusIoT, classe, redondance), les lance, les suit objet par objet et les supprime ; voir [Objets LoRaWAN](../03-api/objets-lorawan.md#mises-à-jour-par-radio-fuota).
- **Packet Broker.** ChirpStack ne s'y raccorde pas : il propose l'itinérance passive (LoRaWAN Backend Interfaces, NetID secondaires depuis 4.17). L'échange de trafic avec d'autres réseaux passe donc par des accords d'itinérance entre opérateurs, qui supposent un NetID attribué par la LoRa Alliance. C'est un sujet d'exploitation et de contrats, pas de développement : rien à coder dans SinusIoT tant qu'aucun accord n'est en vue.
