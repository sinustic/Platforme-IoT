# ADR 0009 : plusieurs serveurs réseau et correspondance des espaces

Statut : accepté (jalon 9a)

## Contexte

Un même SinusIoT peut servir un réseau central et un réseau de laboratoire, chacun avec son ChirpStack. Les objets LoRaWAN se déclaraient deux fois, dans ChirpStack puis dans SinusIoT ; pour les créer depuis SinusIoT (jalon 9b), chaque espace doit savoir où vont ses objets dans ChirpStack.

## Décision

- Les serveurs réseau sont des données (`network_servers`), plus de la configuration : on en ajoute sans redémarrer. Les variables `CHIRPSTACK_API_*` ne servent plus qu'à créer le premier.
- Un espace principal correspond à un locataire ChirpStack, chaque sous-espace à une application de ce locataire (`network_links`). Les passerelles restent communes.
- Les profils d'objets sont les profils globaux de ChirpStack, lus en direct.
- L'accès à ChirpStack passe par l'interface `NetworkDriver` ; ChirpStack en est la seule implémentation pour l'instant.
- Détacher un espace ne supprime rien dans ChirpStack : une erreur de manipulation ne doit pas effacer des clés d'objets.

## Conséquences

- La supervision des passerelles suit le serveur par défaut ; les passerelles de plusieurs serveurs viendront avec leur gestion depuis SinusIoT (9c).
- Un locataire ChirpStack créé puis abandonné (échec au milieu du raccordement) reste dans ChirpStack ; le rapprochement de 9b les signalera.
