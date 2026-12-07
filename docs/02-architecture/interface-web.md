# Interface web

Application React 19 + Vite (`apps/web`), en TypeScript, servie sous `/` et qui appelle l'API sous `/api/v1` (en développement, Vite relaie `/api` vers `localhost:3000`).

## Écrans

| Chemin | Contenu |
| --- | --- |
| (sans session) | Connexion par e-mail et mot de passe |
| `/objets` | Objets de l'espace : état, fraîcheur du dernier message, batterie, signal, dernières valeurs ; filtres par état et recherche ; ajout d'un objet (opérateur) |
| `/objets/:id` | Fiche : alertes en cours, dernières valeurs, courbe d'une mesure sur 24 h, 7 j ou 30 j (moyenne et écart min–max, valeurs en tableau), position (opérateur) |
| `/alertes` | Alertes en cours (avec « Prendre en charge »), alertes terminées, règles (création, activation, suppression). Le nombre d'alertes à traiter s'affiche dans le bandeau |
| `/carte` | Objets placés sur une carte OpenStreetMap, colorés par état |

Un utilisateur rattaché à plusieurs espaces (ou un super-admin) change d'espace depuis le bandeau.

## Règles d'affichage

- **États** : actif, muet (aucun message depuis 6 h), jamais vu, désactivé. Chaque état a une icône, un libellé et une couleur réservée. Le seuil de 6 h deviendra réglable par profil d'objet.
- **Batterie** : lue dans les mesures `battery`, `battery.level` (%), `battery.voltage` (V) ou l'alerte `battery.low`.
- **Signal** : meilleure réception du dernier message. LoRaWAN : bon si SNR ≥ 0 dB et RSSI ≥ −110 dBm, moyen si SNR ≥ −10 dB, faible sinon. Cellulaire : bon dès −85 dBm, moyen dès −100 dBm.
- **Courbes** : agrégées par l'API (`/measurements/series`), environ 300 points quelle que soit la période.

## Choix techniques

| Besoin | Outil |
| --- | --- |
| Navigation | React Router |
| Données serveur, cache, rafraîchissement (30 s) | TanStack Query |
| Carte | Leaflet (`react-leaflet`), chargée seulement sur la page Carte |
| Courbes | Composant SVG maison (`SeriesChart`), sans dépendance |
| Police | Schibsted Grotesk, embarquée (`@fontsource`) |

Le jeton de connexion est gardé dans le `localStorage` du navigateur jusqu'à son expiration. En production, l'API et l'interface doivent être servies sur le même domaine en HTTPS.

Les tuiles `tile.openstreetmap.org` conviennent au développement et aux petits volumes ; en production, prévoir un fournisseur de tuiles ou un serveur de tuiles propre (politique d'usage d'OpenStreetMap).

## Réseau (opérateurs de la plateforme)

Visible seulement des super-administrateurs, sous un séparateur dans le menu, avec le nombre de passerelles hors ligne. La page ne dépend d'aucun espace.

- **Réseau** : compteurs (en ligne, hors ligne, jamais vues, trames sur 24 h), bandeau des passerelles en panne, tableau trié pannes d'abord, carte des passerelles, incidents récents.
- **Passerelle** : état et durée, trafic par heure ou par jour (histogramme), qualité radio (SNR et RSSI médians, part des trames faibles, répartition des facteurs d'étalement), objets entendus du moins bien reçu au mieux reçu, historique des pannes.

Hors ligne utilise la couleur critique, toujours avec une icône (antenne barrée) et un libellé.

## Intégrations (opérateurs et administrateurs d'un espace)

- **Webhooks** : liste avec état du dernier envoi, création (administrateur), secret affiché une seule fois, envoi de test, journal des 50 derniers envois avec relance, désactivation, nouveau secret, suppression.
- **Export** des mesures de tout l'espace en CSV (Excel français ou CSV standard), sur 7 jours à 12 mois.
- Lien vers la documentation de l'API (`/api/docs`).

Sur la fiche objet : export CSV de l'objet et, pour un administrateur, la case « Données ouvertes » avec l'adresse publique.
