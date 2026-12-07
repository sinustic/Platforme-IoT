# SinusIoT

SinusIoT est la plateforme IoT multi-protocoles de [SinusTic](https://sinustic.com) : elle reçoit les données des objets connectés (LoRaWAN, cellulaire, MQTT ou HTTP direct), les normalise, les stocke et les transforme en tableaux de bord, alertes, API et données ouvertes.

> État : socle en cours de développement (v0.1).

## Contenu du dépôt

| Dossier | Contenu |
| --- | --- |
| `apps/api` | API NestJS + Prisma : ingestion HTTP et MQTT, comptes et rôles, clés API, locataires, objets, mesures |
| `apps/web` | Interface React (Vite) : connexion, liste et état des objets, courbes, carte |
| `packages/message-model` | Format de message normalisé et connecteurs d'entrée (ChirpStack, JSON direct) |
| `deploy` | Pile Docker : PostgreSQL/TimescaleDB, Mosquitto, Redis, ChirpStack v4 |
| `docs` | Définition, architecture, API, exploitation |

## Démarrage rapide

Prérequis : Node.js 24 et Docker.

```bash
npm install                                   # installe et compile les paquets partagés
cp deploy/.env.example deploy/.env            # puis changer les mots de passe
npm run stack:up                              # base, broker MQTT, ChirpStack (http://localhost:8080)
npm run dev:api                               # API sur http://localhost:3000/api/v1
npm run dev:web                               # interface sur http://localhost:5173
npm test                                      # tests unitaires et de bout en bout
```

Le détail est dans [docs/04-exploitation/demarrage-local.md](docs/04-exploitation/demarrage-local.md).

## Documentation

Voir [docs/README.md](docs/README.md).
