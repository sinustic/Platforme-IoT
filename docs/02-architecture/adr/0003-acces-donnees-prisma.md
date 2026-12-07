# ADR 0003 — Accès aux données avec Prisma, séries temporelles en hypertables

- Statut : accepté
- Date : 2026-12-07

## Décision

- L'API accède à PostgreSQL avec **Prisma 7** (client généré dans `apps/api/src/generated/prisma`, adaptateur `@prisma/adapter-pg`).
- Le schéma est dans `apps/api/prisma/schema.prisma`, les migrations dans `apps/api/prisma/migrations`.
- Les tables `measurements` et `uplinks` sont des **hypertables TimescaleDB** (partitions de 7 jours), créées par SQL dans la migration initiale.
- Une mesure = une ligne `(device_id, name, time)` avec trois colonnes de valeur (`value_num`, `value_text`, `value_bool`), une seule renseignée.
- L'idempotence repose sur `uplinks (message_id, time)` : un message déjà reçu n'ajoute aucune mesure.

## Raisons

- Prisma est l'ORM TypeScript le plus répandu, avec migrations versionnées et types générés.
- Le format « une ligne par mesure » accepte n'importe quel objet sans changer le schéma, ce qu'exige le multi-protocoles.
- Les hypertables gardent les requêtes par objet et par période rapides quand le volume grandit, et permettront compression et rétention par offre.

## Conséquences

- Les requêtes propres à TimescaleDB (agrégats `time_bucket`, dernière valeur) passent par `$queryRaw`.
- Les mesures n'ont pas de clé étrangère vers `devices` : la suppression d'un objet laisse ses mesures, à purger par une tâche dédiée.
