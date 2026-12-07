# ADR 0005 : Comptes MQTT et ingestion fiable

Statut : accepté

## Contexte

Les objets cellulaires et les passerelles industrielles publient en MQTT. Le broker ne doit accepter que des clients connus, et un locataire ne doit pas pouvoir injecter des mesures dans les objets d'un autre. Les comptes doivent pouvoir être créés et révoqués depuis SinusIoT, sans redémarrer le broker.

## Décision

- Mosquitto 2 avec le plugin **Dynamic Security** : comptes, rôles et ACL stockés par le broker et modifiables à chaud par l'API MQTT `$CONTROL/dynamic-security/v1`.
- Comptes de la pile (`chirpstack`, `gateway-bridge`, `sinusiot-api`) créés au démarrage par un conteneur `mqtt-init` idempotent, à partir des mots de passe de `deploy/.env`.
- Comptes des locataires créés par l'API (rôle `dynsec-admin` du compte `sinusiot-api`) : un rôle `tenant-{slug}` autorise seulement la publication sur `sinusiot/{slug}/up/+`. L'API vérifie en plus que l'objet appartient au locataire du slug.
- Acquittement QoS 1 après stockage, traitement séquentiel par connexion (contre-pression naturelle), trois reprises en cas d'erreur de stockage. Montée en charge par plusieurs instances de l'API en abonnement partagé.

## Conséquences

- Pas de dépendance à EMQX ni à un service d'authentification externe en développement ; le passage à EMQX en production reste possible (mêmes topics, ACL à reproduire).
- Le compte `sinusiot-api` peut administrer tous les comptes du broker : son mot de passe est un secret de production au même titre que celui de la base.
- Un message abandonné après les reprises est perdu (journalisé) ; une file persistante (Redis) pourra être ajoutée si le volume l'exige.
- Le port 1883 n'est pas chiffré : en production, un listener TLS (8883) est requis.
