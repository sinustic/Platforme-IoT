# Architecture

Chaque source passe par son connecteur et devient le même **message normalisé**. Tout ce qui suit (stockage, alertes, API, tableaux de bord) ignore le protocole d'origine : c'est ce qui rend SinusIoT réutilisable au-delà du LoRaWAN.

```mermaid
flowchart TD
  L[Objets LoRaWAN] --> G[Passerelles<br/>Basics Station TLS]
  G --> CS[ChirpStack v4<br/>serveur réseau]
  C[Objets cellulaires<br/>LTE/2G, NB-IoT] --> K
  T[Sources tierces<br/>TTN, MQTT, HTTP] --> K
  CS --> K[Connecteurs d'entrée]
  K --> M[Décodage et message normalisé]
  M --> R[(Locataires et objets)]
  M --> S[(Séries temporelles<br/>PostgreSQL + TimescaleDB)]
  M --> A[Règles d'alerte]
  R --> API[API REST et flux MQTT]
  S --> API
  A --> N[Notifications<br/>SMS, e-mail, webhooks]
  API --> D[Tableaux de bord]
  API --> DEV[Développeurs]
  API --> OD[Données ouvertes]
```

## Composants

| Composant | Technologie | Rôle |
| --- | --- | --- |
| Serveur réseau LoRaWAN | ChirpStack v4 | Passerelles, déduplication, ADR, clés, OTAA |
| Broker MQTT | Mosquitto (dev), EMQX envisagé en production | Transport entre ChirpStack, l'API et les clients |
| Base de données | PostgreSQL 17 + TimescaleDB | Données métier et séries temporelles dans une seule base |
| API | NestJS (TypeScript) | Ingestion, objets, mesures, alertes, API publique |
| Interface | React + Vite | Tableaux de bord, administration |
| Paquet partagé | `@sinusiot/message-model` | Format normalisé et connecteurs, sans dépendance |

Toute la pile tourne en conteneurs. Le même fichier de déploiement sert sur un poste de développement, sur un VPS et chez l'hébergeur de production. ChirpStack est le seul composant spécifique au LoRaWAN, et il est remplaçable.

## Décisions

Les décisions d'architecture sont tracées dans [adr/](adr).
