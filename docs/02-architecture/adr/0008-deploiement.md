# ADR 0008 : déploiement sur un serveur avec Docker Compose et Caddy

Statut : accepté (jalon 8)

## Contexte

La plateforme doit tourner chez un hébergeur ou sur un VPS, être installée et mise à jour par une petite équipe, et se restaurer après la perte du serveur. Les objets doivent pouvoir publier en MQTT chiffré.

## Décision

- **Un seul serveur, Docker Compose.** `deploy/docker-compose.prod.yml` complète le fichier de développement : mêmes services, plus l'API et l'interface, et les ports internes fermés. Pas de Kubernetes : inutile au volume visé, et plus lourd à exploiter.
- **Caddy en frontal.** Il sert l'interface (fichiers statiques construits dans son image), fait proxy de l'API, de ChirpStack et du MQTT sur WebSocket, et obtient puis renouvelle seul les certificats Let's Encrypt.
- **MQTT chiffré sur 8883** avec le certificat de Caddy, repris par le broker au démarrage ; un redémarrage hebdomadaire prend en compte le renouvellement. MQTT sur WebSocket (`wss://…/mqtt`) pour les navigateurs et les réseaux qui filtrent 8883.
- **Images construites sur le serveur** à partir du dépôt (`git pull` puis `docker compose build`), sans registre d'images pour l'instant.
- **Migrations au démarrage de l'API** (`prisma migrate deploy`), donc à chaque mise à jour.
- **Sauvegardes logiques** (`pg_dump` des deux bases et comptes MQTT) chaque nuit, conservées 14 jours, copiables hors site par rsync. Restauration testée de bout en bout.
- **Une commande d'exploitation** (`deploy/sinusiot`) pour l'installation, la mise à jour, la sauvegarde, la restauration et le premier compte.

## Conséquences

- Coupure de quelques secondes à chaque mise à jour de l'API ; pas de haute disponibilité.
- Le serveur a besoin d'accès Internet pour construire les images. Un registre (GitHub Container Registry) pourra être ajouté pour déployer des images testées par la CI.
- Au-delà d'un serveur (charge ou disponibilité), il faudra séparer la base et le broker ; les images et la configuration par variables d'environnement le permettent.
