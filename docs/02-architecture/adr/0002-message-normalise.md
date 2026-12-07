# ADR 0002 — Message normalisé unique

- Statut : accepté
- Date : 2026-12-07

## Décision

Toute donnée entrante est convertie par un connecteur en un `NormalizedMessage` (paquet `@sinusiot/message-model`) avant toute autre étape. Les métadonnées propres au protocole (RSSI, SNR, SF, passerelles pour LoRaWAN) sont rangées dans `transport` et restent optionnelles pour le reste de la chaîne.

## Conséquences

- Ajouter un protocole = écrire un connecteur et ses tests, sans toucher au stockage, aux alertes ni à l'API.
- Les locataires, droits et quotas ne dépendent pas du modèle de ChirpStack : un objet SinusIoT est relié à sa source par `device.source` + `device.externalId`.
- L'identifiant `id` du message sert à éliminer les doublons (`chirpstack:<deduplicationId>`, `direct:<deviceId>:<messageId>`).
