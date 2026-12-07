# ADR 0006 : supervision des passerelles par l'API gRPC de ChirpStack

Statut : accepté (jalon 6)

## Contexte

L'opérateur doit voir une passerelle hors ligne en moins de 5 minutes, avec son trafic et la qualité radio. Deux sources possibles :

1. les messages des passerelles sur MQTT (`eu868/gateway/+/event/stats`, `state/conn`), encodés en Protobuf par le pont ;
2. l'API gRPC de ChirpStack, qui connaît déjà chaque passerelle, son dernier signe et ses métriques de trafic.

## Décision

SinusIoT interroge l'API gRPC de ChirpStack chaque minute (paquet officiel `@chirpstack/chirpstack-api`) et calcule lui-même l'état à partir du dernier signe, avec un délai réglable (180 s par défaut). La qualité radio (RSSI, SNR, facteur d'étalement) est calculée sur les métadonnées des trames déjà stockées par SinusIoT.

La source des passerelles est une classe abstraite (`GatewaySource`) : les tests utilisent une fausse source, et un autre serveur réseau pourra s'ajouter de la même façon.

## Conséquences

- Aucun changement de configuration du pont ni du broker. ChirpStack reste la référence pour la liste des passerelles : elles se déclarent dans ChirpStack, pas dans SinusIoT.
- La détection se fait en 4 min au plus (délai + intervalle). C'est dans l'objectif. Si un jour il faut moins d'une minute, l'abonnement à `state/conn` pourra compléter la synchronisation.
- Si ChirpStack ne répond pas, les états sont gelés et l'erreur est affichée, plutôt que de déclarer toutes les passerelles en panne.
- La qualité radio ne couvre que les objets déclarés dans SinusIoT. Le trafic, lui, vient de ChirpStack et couvre toutes les trames.
