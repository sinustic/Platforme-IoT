import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';

/**
 * Indicateurs Prometheus de l'API. Le registre est un singleton de module :
 * n'importe quel service peut incrémenter un compteur sans injection.
 */
export const registry = new Registry();
registry.setDefaultLabels({ service: 'sinusiot-api' });
collectDefaultMetrics({ register: registry, prefix: 'sinusiot_' });

export const httpDuration = new Histogram({
  name: 'sinusiot_http_request_duration_seconds',
  help: 'Durée des requêtes HTTP, par route et code de réponse',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export type IngestOutcome =
  | 'stored'
  | 'duplicate'
  | 'unknown_device'
  | 'device_disabled'
  | 'forbidden'
  | 'error';

export const ingestMessages = new Counter({
  name: 'sinusiot_ingest_messages_total',
  help: 'Messages reçus par l’ingestion, par protocole et résultat',
  labelNames: ['protocol', 'outcome'] as const,
  registers: [registry],
});

export const ingestMeasurements = new Counter({
  name: 'sinusiot_ingest_measurements_total',
  help: 'Mesures enregistrées',
  registers: [registry],
});

export const ingestDuration = new Histogram({
  name: 'sinusiot_ingest_store_duration_seconds',
  help: 'Durée d’enregistrement d’un message (base, alertes, webhooks)',
  buckets: [0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

export const ingestDelay = new Histogram({
  name: 'sinusiot_ingest_delay_seconds',
  help: 'Délai entre l’instant de la mesure (horodatage réseau ou objet) et son enregistrement',
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300],
  registers: [registry],
});

export const storageBytes = new Gauge({
  name: 'sinusiot_storage_bytes',
  help: 'Place occupée sur disque par table de séries temporelles',
  labelNames: ['table'] as const,
  registers: [registry],
});

export const storageRows = new Gauge({
  name: 'sinusiot_storage_rows_estimate',
  help: 'Nombre approximatif de lignes par table de séries temporelles',
  labelNames: ['table'] as const,
  registers: [registry],
});

export const storageCompressionRatio = new Gauge({
  name: 'sinusiot_storage_compression_ratio',
  help: 'Taille avant / après compression des morceaux compressés',
  labelNames: ['table'] as const,
  registers: [registry],
});

export const storageChunks = new Gauge({
  name: 'sinusiot_storage_chunks',
  help: 'Morceaux (chunks) par table et état de compression',
  labelNames: ['table', 'state'] as const,
  registers: [registry],
});

export const jobLastRunFailed = new Gauge({
  name: 'sinusiot_timescale_job_failed',
  help: 'Vaut 1 si la dernière exécution de la tâche TimescaleDB a échoué (compression, agrégats, rétention)',
  labelNames: ['job', 'table'] as const,
  registers: [registry],
});

/** Durée écoulée en secondes depuis `start` (process.hrtime.bigint()). */
export function secondsSince(start: bigint): number {
  return Number(process.hrtime.bigint() - start) / 1e9;
}
