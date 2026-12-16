-- Tenue de la charge (environ 350 millions de mesures par an).
-- Voir docs/02-architecture/adr/0006-stockage-series-temporelles.md.
--
-- 1. Compression TimescaleDB des morceaux de plus de 7 jours : les mesures sont
--    regroupées par objet et grandeur, triées par date, ce qui divise la place
--    occupée par 10 à 20. Les insertions tardives et l'élimination des doublons
--    restent possibles sur les morceaux compressés.
-- 2. Agrégats continus horaires et journaliers (compressés eux aussi) : les
--    courbes sur des semaines ou des années lisent quelques milliers de lignes
--    au lieu de millions.
-- 3. La rétention (durée de conservation) est appliquée au démarrage de l'API
--    selon la configuration (STORAGE_RETENTION_*), pas ici, pour rester réglable.

ALTER TABLE measurements SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id, name',
  timescaledb.compress_orderby = 'time DESC'
);
SELECT add_compression_policy('measurements', INTERVAL '7 days', if_not_exists => true);

ALTER TABLE uplinks SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'device_id',
  timescaledb.compress_orderby = 'time DESC'
);
SELECT add_compression_policy('uplinks', INTERVAL '7 days', if_not_exists => true);

-- Agrégat horaire : toutes les grandeurs (count) et, pour les numériques, somme,
-- min et max. La moyenne se recalcule par somme / nombre, ce qui permet de
-- regrouper plusieurs heures sans fausser le résultat.
CREATE MATERIALIZED VIEW measurements_hourly
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket(INTERVAL '1 hour', time) AS bucket,
  device_id,
  name,
  count(*) AS samples,
  count(value_num) AS num_count,
  sum(value_num) AS num_sum,
  min(value_num) AS num_min,
  max(value_num) AS num_max,
  max(time) AS last_time
FROM measurements
GROUP BY 1, 2, 3
WITH NO DATA;

SELECT add_continuous_aggregate_policy('measurements_hourly',
  start_offset => INTERVAL '3 days',
  end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '15 minutes',
  if_not_exists => true);

-- Agrégat journalier, calculé à partir de l'agrégat horaire.
CREATE MATERIALIZED VIEW measurements_daily
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket(INTERVAL '1 day', bucket) AS bucket,
  device_id,
  name,
  sum(samples)::bigint AS samples,
  sum(num_count)::bigint AS num_count,
  sum(num_sum) AS num_sum,
  min(num_min) AS num_min,
  max(num_max) AS num_max,
  max(last_time) AS last_time
FROM measurements_hourly
GROUP BY 1, 2, 3
WITH NO DATA;

SELECT add_continuous_aggregate_policy('measurements_daily',
  start_offset => INTERVAL '7 days',
  end_offset => INTERVAL '1 day',
  schedule_interval => INTERVAL '1 hour',
  if_not_exists => true);

-- L'agrégat horaire compte environ un quart des lignes brutes (4 messages par
-- heure) : il est compressé lui aussi, au-delà de la fenêtre de recalcul
-- nocturne des mesures tardives (30 jours, voir StorageService).
ALTER MATERIALIZED VIEW measurements_hourly SET (timescaledb.compress = true);
SELECT add_compression_policy('measurements_hourly', INTERVAL '45 days', if_not_exists => true);
ALTER MATERIALIZED VIEW measurements_daily SET (timescaledb.compress = true);
SELECT add_compression_policy('measurements_daily', INTERVAL '90 days', if_not_exists => true);

CREATE INDEX IF NOT EXISTS measurements_hourly_device_name_bucket_idx
  ON measurements_hourly (device_id, name, bucket DESC);
CREATE INDEX IF NOT EXISTS measurements_daily_device_name_bucket_idx
  ON measurements_daily (device_id, name, bucket DESC);
