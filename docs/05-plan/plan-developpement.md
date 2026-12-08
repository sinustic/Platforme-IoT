# Plan de développement

Le MVP de SinusIoT est atteint au jalon 8 : des objets LoRaWAN et cellulaires remontent leurs mesures dans un espace isolé par locataire, visibles sur un tableau de bord, avec des alertes SMS, sur un serveur déployé.

Chaque jalon se termine par une pull request relue, CI verte, avec sa documentation à jour dans `docs/`.

| Jalon | Contenu | Fini quand |
| --- | --- | --- |
| 0. Socle ✅ | Monorepo, message normalisé, connecteurs ChirpStack et JSON direct, pile Docker, CI | Fusionné (PR 1) |
| 1. Persistance ✅ | Schéma PostgreSQL : locataires, projets, profils d'objets, objets, mesures (hypertable TimescaleDB). L'ingestion rattache le message à son objet et stocke les mesures. API de base sur les locataires, objets et mesures | Une trame ChirpStack ou un envoi direct crée des lignes de mesures lisibles par l'API ; un objet inconnu est refusé et compté |
| 2. Authentification et rôles ✅ | Comptes, connexion (JWT), rôles (super-admin, admin, opérateur, lecteur), clés API par locataire, isolement des données par locataire | Un utilisateur ne voit que les données de son locataire ; tests d'isolement |
| 3. Ingestion MQTT ✅ | Abonnement aux événements ChirpStack sur MQTT (`application/+/device/+/event/up`), envoi direct en MQTT par compte de locataire, broker sans accès anonyme, élimination des doublons, acquittement après stockage et reprises | Une passerelle réelle remonte des mesures sans intégration HTTP à configurer (validé sur broker réel en test ; essai avec une passerelle physique à faire) |
| 4. Interface web ✅ | Connexion, liste des objets et état (dernière mesure, batterie, signal), courbes par mesure, carte des objets | Un locataire suit ses objets depuis le navigateur |
| 5. Alertes ✅ | Règles de seuil et d'objet muet, notifications SMS et e-mail, acquittement, historique | Une alerte SMS part en moins de 60 s après la mesure |
| 6. Supervision réseau ✅ | État des passerelles ChirpStack, trafic, qualité radio (RSSI, SNR, SF), vue opérateur, alerte SMS/e-mail de l'astreinte réseau | L'opérateur voit une passerelle hors ligne en moins de 5 min (4 min au plus avec les réglages par défaut) |
| 7. API publique, intégrations et sous-espaces ✅ (partie 1 : OpenAPI, CSV, webhooks, données ouvertes ; partie 2 : SMS par espace, sous-espaces) | Documentation OpenAPI en français, export CSV, premier jeu de données ouvert. Webhooks : envoi en temps réel des mesures et des alertes vers le site ou l'application du client. Agrégateur SMS par locataire : le locataire peut utiliser son propre compte (MTN, Moov, Twilio…), sinon celui de la plateforme avec un quota. Sous-espaces : un locataire (ex. une université) crée lui-même des espaces isolés (ex. un par cours), avec quota d'objets et leurs propres membres | Un développeur externe lit ses mesures avec la doc seule ; un webhook reçoit une mesure en moins de 10 s ; un administrateur ouvre un sous-espace sans passer par SinusTic |
| 8. Déploiement | Images Docker de l'API et du web, reverse proxy TLS, sauvegardes quotidiennes, procédure de mise à jour, déploiement sur VPS | La plateforme tourne sur un serveur et se restaure depuis une sauvegarde |

Après le MVP, par ordre de priorité : provisionnement des objets dans ChirpStack depuis SinusIoT, connecteur TTN, décodeurs gérés dans la plateforme, comptage d'usage et export de facturation, offres et quotas, application mobile terrain, connecteurs NB-IoT opérateurs.

## Règles de travail

- Une branche et une pull request par jalon, ou par partie de jalon quand il est gros.
- Toute nouvelle source de données passe par un connecteur de `packages/message-model`, avec ses tests.
- Les décisions techniques importantes sont tracées dans `docs/02-architecture/adr/`.
- Aucune donnée de client, clé ou mot de passe dans le dépôt (il est public).
