# Intégration ChirpStack (jalon 9)

Note d'architecture. Statut : proposée, à affiner au démarrage du jalon.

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

## Questions ouvertes

- Un sous-espace qui a ses propres passerelles (par exemple une salle de TP) : locataire ChirpStack à part, ou passerelles partagées ?
- Import des objets déjà déclarés dans ChirpStack au moment du raccordement d'un serveur existant.
- Profils d'objets : catalogue géré par l'opérateur, ou créés par chaque espace ?
