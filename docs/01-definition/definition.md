# SinusIoT — Définition

SinusIoT est un produit SinusTic indépendant : la couche applicative souveraine qui transforme les données des objets en mesures, alertes et services, quel que soit le réseau. Elle peut servir d'opérateur à un réseau LoRaWAN ouvert à grande échelle comme équiper un client privé (campus, industrie, collectivité).

## Objectifs

1. Opérer un réseau LoRaWAN ouvert : intégration ChirpStack v4, multi-locataire, quotas, offres (Éducation gratuite, Startup, Entreprise, Collectivités).
2. Rester indépendante du protocole : LoRaWAN d'abord, puis cellulaire (LTE/2G), NB-IoT/LTE-M, MQTT ou HTTP direct, passerelles industrielles.
3. Être hébergeable localement et déplaçable sans réécriture (conteneurs, aucune dépendance à un cloud propriétaire).
4. Produire des données exploitables : séries temporelles, API, données ouvertes, jeux de données pour l'IA.

## Périmètre

Dans le périmètre :

- gestion des locataires, utilisateurs, objets, passerelles (vue supervision) ;
- ingestion multi-protocoles, décodage, normalisation, stockage des mesures ;
- tableaux de bord, règles d'alerte, notifications (SMS, e-mail) ;
- API REST, flux MQTT par locataire, portail développeur en français ;
- publication de données ouvertes non personnelles ;
- comptage d'usage par objet, base de la facturation.

Hors périmètre (assuré par d'autres briques) :

- le serveur réseau LoRaWAN lui-même (ChirpStack : déduplication, ADR, clés, OTAA) ;
- le firmware des objets ;
- la comptabilité et l'encaissement (seul l'export d'usage est fourni) ;
- l'installation physique des passerelles.

## Définitions

| Terme | Définition | Exemple |
| --- | --- | --- |
| Locataire (tenant) | Organisation cliente avec son espace isolé, ses utilisateurs, ses quotas et son offre | une université, une mairie |
| Projet | Regroupement d'objets d'un locataire autour d'un usage | « Chaîne du froid centre de santé » |
| Objet (device) | Équipement qui émet des mesures ou reçoit des commandes, quel que soit son protocole | sonde de température, carte Nexus |
| Profil d'objet | Modèle partagé par plusieurs objets : décodeur, mesures, unités, seuils par défaut | « Sonde froid LHT65 » |
| Connecteur | Adaptateur qui reçoit les données d'une source et les convertit au format interne | ChirpStack, TTN, MQTT direct, HTTP |
| Décodeur | Fonction qui transforme une charge utile brute en mesures nommées | octets `0x01 0x2C` vers `temperature = 30,0 °C` |
| Message | Unité reçue d'un objet, normalisée : objet, horodatage, mesures, métadonnées de transport | voir [format](../03-api/ingestion.md) |
| Mesure | Valeur datée d'une grandeur d'un objet | `temperature`, `water_level` |
| Métadonnées de transport | Informations propres au protocole, optionnelles | LoRa : RSSI, SNR, SF, passerelles |
| Passerelle | Équipement relais du réseau, supervisé par la plateforme | RAK7240 |
| Règle d'alerte | Condition sur les mesures ou l'état d'un objet qui déclenche une notification | niveau d'eau > 3 m, objet muet depuis 2 h |
| Commande (downlink) | Message envoyé vers un objet | fermer une vanne |
| Jeu de données ouvert | Sélection de mesures non personnelles publiée avec licence et métadonnées | météo, qualité de l'air |
| Offre | Formule d'un locataire : quotas d'objets et de messages, rétention, SLA | Éducation & Recherche |

## Rôles

| Rôle | Qui | Droits |
| --- | --- | --- |
| Super-admin opérateur | Équipe SinusTic (NOC) | Locataires, offres, supervision des passerelles et SLA, usages globaux |
| Admin locataire | Responsable côté client | Utilisateurs, projets, objets, règles d'alerte, clés API de son espace |
| Opérateur locataire | Agent terrain, technicien | Enregistrer et suivre des objets, acquitter des alertes |
| Lecteur | Décideur, élu | Consulter tableaux de bord et rapports |
| Développeur (clé API) | Startup, étudiant, intégrateur | Lire les mesures, s'abonner aux flux, envoyer des commandes |
| Public | Chercheurs, citoyens | Télécharger les jeux de données ouverts, sans compte |

## Modules

| Module | Rôle | MVP | Version suivante |
| --- | --- | --- | --- |
| Identité et locataires | Comptes, rôles, locataires, clés API | Simplifié | Offres, quotas |
| Registre d'objets | Objets, profils, projets | Oui | Import en masse, provisionnement ChirpStack |
| Ingestion et connecteurs | Réception, décodage, normalisation | ChirpStack, JSON direct | TTN, MQTT direct |
| Séries temporelles | Mesures, agrégats, rétention | Oui | Rétention par offre, export |
| Tableaux de bord | Cartes, courbes, état des objets | Un par scénario | Configurables par le locataire |
| Alertes et notifications | Règles, SMS, e-mail, acquittement | Seuils, objet muet, SMS | Règles combinées, webhooks |
| Supervision réseau | État des passerelles, trafic, qualité radio | État des passerelles | Tableau NOC, SLA, cartes de couverture |
| API et portail développeur | REST, MQTT par locataire, doc FR | API de lecture | Portail complet, décodeurs partagés |
| Données ouvertes | Jeux anonymisés | Export CSV | Catalogue, licences, API publique |
| Usage et facturation | Comptage par objet et locataire | Non | Export mensuel par offre |

Scénarios de démonstration du MVP : supervision passive de feux tricolores (état des lampes, coupures), chaîne du froid (sondes de température), niveau d'eau.

Critères de réussite proposés : mesure visible au tableau de bord moins de 10 s après réception, alerte SMS envoyée en moins de 60 s, 100 jours de données conservées et exportables en CSV.
