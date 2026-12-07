# ADR 0001 — Stack technique

- Statut : accepté (2026-12-07)
- Date : 2026-12-07

## Contexte

La plateforme reçoit des données en continu (MQTT, HTTP), doit rester hébergeable localement et être reprise par l'équipe SinusTic, qui pratique Laravel, React et NestJS.

## Décision

- Backend : **NestJS** (TypeScript, Node.js 24).
- Frontend : **React + Vite** (TypeScript).
- Base : **PostgreSQL + TimescaleDB**.
- Serveur réseau LoRaWAN : **ChirpStack v4**.
- Monorepo npm workspaces : `apps/*`, `packages/*`.

## Raisons

- L'ingestion tourne en continu (abonnements MQTT, files de traitement) : Node.js y est plus à l'aise que PHP.
- Un seul langage du connecteur à l'interface, avec des types partagés (`@sinusiot/message-model`).
- NestJS est l'un des frameworks Node les plus répandus et intègre MQTT, WebSocket et les tâches planifiées.
- TimescaleDB évite une seconde base pour les séries temporelles ; ChirpStack utilise déjà PostgreSQL.

## Alternatives écartées

- Laravel : maîtrisé par l'équipe, mais l'ingestion continue demanderait un service Node séparé.
- AdonisJS : moins connu de l'équipe.
