# ADR 0007 : webhooks avec file d'envoi en base

Statut : accepté (jalon 7)

## Contexte

Les clients veulent recevoir leurs mesures et alertes sur leur propre site ou application, en temps réel, sans interroger l'API en boucle. Un envoi ne doit pas ralentir l'ingestion, ni se perdre si le site du client ou l'API redémarre.

## Décision

- Chaque événement crée une ligne `webhook_deliveries` (statut `PENDING`) dans PostgreSQL. Un répartiteur l'expédie aussitôt, puis toutes les 5 s pour les reprises.
- Les envois dus sont réservés par `UPDATE … FOR UPDATE SKIP LOCKED` avec un bail de 60 s : plusieurs instances se partagent la file sans doublon, et un envoi d'une instance arrêtée est repris.
- Signature HMAC-SHA256 de `<horodatage>.<corps>` avec un secret par webhook (même principe que Stripe ou GitHub), horodatage contre le rejeu.
- Reprises 30 s, 2 min, 10 min, 1 h, 6 h ; désactivation après 10 envois abandonnés d'affilée.
- Adresses internes refusées en production, à l'enregistrement et à chaque envoi (DNS revérifié), redirections non suivies : un client ne peut pas faire sonder le réseau de la plateforme.

Pas de file externe (Redis, RabbitMQ) : PostgreSQL suffit au volume visé et évite un service de plus à exploiter.

## Conséquences

- Livraison « au moins une fois » : le client déduplique avec `X-SinusIoT-Delivery`.
- L'ordre n'est pas garanti entre deux envois proches ; le client se fie à `observedAt`.
- Au-delà de quelques centaines d'envois par seconde, il faudra une file dédiée ; l'interface `WebhooksService` ne changera pas.
