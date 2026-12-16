# ADR 0010 : stockage des séries temporelles à grande échelle

Statut : accepté (jalon 11d)

## Contexte

La plateforme doit tenir environ 350 millions de mesures par an (par exemple 2 000 objets envoyant 5 grandeurs toutes les 15 minutes), sur un seul serveur, avec des courbes qui s'affichent en moins d'une seconde sur un an d'historique. Sans précaution, une année de mesures brutes occupe plusieurs dizaines de gigaoctets et une courbe annuelle lit 35 000 lignes par grandeur et par objet.

## Décision

- **Compression TimescaleDB** des morceaux (chunks) de plus de 7 jours, pour les mesures (`measurements`, regroupées par objet et grandeur) et les trames (`uplinks`, regroupées par objet). Les insertions tardives et l'élimination des doublons restent possibles sur les morceaux compressés.
- **Agrégats continus** `measurements_hourly` et `measurements_daily` (nombre, somme, min, max, dernière date). Ils stockent la somme et non la moyenne, pour pouvoir regrouper plusieurs heures sans fausser le résultat. Ils sont en temps réel (`materialized_only = false`) : les heures pas encore calculées sont lues dans les mesures brutes. Ils sont compressés au-delà de 45 jours (horaire) et 90 jours (journalier).
- **Lecture des courbes** : l'API choisit la table selon la largeur d'intervalle (brut sous l'heure, horaire sous le jour, journalier au-delà) et arrondit l'intervalle à une heure ou un jour entier.
- **Mesures en retard** : les politiques TimescaleDB ne recalculent que les 3 derniers jours (horaire) et 7 jours (journalier). L'API reprend chaque nuit les 30 derniers jours ; seules les heures modifiées sont recalculées.
- **Conservation** : la durée par espace (lot 11c, `RETENTION_*_DAYS`, mesures 730 jours et trames 180 jours par défaut) reste la règle métier. S'y ajoute un plafond de plateforme facultatif (`STORAGE_RETENTION_*`, désactivé par défaut), appliqué par TimescaleDB en supprimant des morceaux entiers, sans coût de suppression ligne à ligne. Il doit rester supérieur ou égal à la plus longue conservation accordée à un espace. Les agrégats journaliers sont toujours conservés, et des minimums (30 et 60 jours) empêchent d'effacer des données que le recalcul nocturne des agrégats doit encore relire.
- **Supervision** : indicateurs Prometheus exposés par l'API (`/api/v1/metrics`, non publié par Caddy), pile Prometheus + Grafana + exportateurs PostgreSQL et machine en option (`docker-compose.monitoring.yml`).

## Conséquences

- Les fonctions de compression et d'agrégats continus relèvent de l'édition communautaire de TimescaleDB (licence Timescale), incluse dans l'image Docker `timescale/timescaledb`. Un hébergeur qui ne fournit que l'édition Apache 2 ne convient pas : il faut l'image Docker ou les paquets officiels de Timescale.
- Une mesure arrivée plus de 30 jours en retard est stockée et visible dans les données brutes et les dernières valeurs, mais n'apparaît dans les courbes longues qu'après un recalcul manuel (voir docs/04-exploitation/charge.md).
- Les journées des agrégats journaliers sont découpées en UTC (minuit UTC = 1 h à Cotonou).
- Les suppressions par espace (lot 11c) portent sur des morceaux déjà compressés : TimescaleDB les décompresse partiellement, ce qui reste acceptable une fois par nuit mais coûte plus qu'un plafond global. Les agrégats ne sont pas touchés tant que la conservation dépasse 30 jours.
- Prisma ne connaît pas les agrégats continus : ils sont créés et lus en SQL brut.
