// Test de volume : remplit la base avec une année de mesures au rythme visé
// (par défaut 2 000 objets, 5 grandeurs toutes les 15 minutes, soit environ
// 350 millions de mesures par an), en compressant au fil de l'eau comme le
// ferait la politique de compression, puis mesure la place occupée.
//
//   DATABASE_URL=postgresql://…/sinusiot_charge node scripts/charge/volume.mjs \
//     --devices 2000 --interval 15 --days 365 --out charge-volume.json
//
// La base doit avoir reçu les migrations (npx prisma migrate deploy).
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { human, options, requireTestDatabase } from './common.mjs';

const o = options({
  devices: 2000,
  interval: 15, // minutes entre deux messages d'un objet
  days: 365,
  uplinkDays: 90, // trames brutes conservées (STORAGE_RETENTION_UPLINKS_DAYS)
  tenant: 'charge',
  jobs: 4, // jours écrits en parallèle
  out: '',
});
const NAMES = ['temperature', 'humidite', 'batterie', 'niveau', 'pression'];
const DAY = 86_400_000;

requireTestDatabase(process.env.DATABASE_URL);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = (sql, params) => db.query(sql, params);

// Locataire, objets et clé API (reprise possible : tout est idempotent).
const tenant = (
  await q(
    `INSERT INTO tenants (id, slug, name) VALUES (gen_random_uuid(), $1, 'Test de charge')
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [o.tenant],
  )
).rows[0].id;
await q(
  `INSERT INTO devices (id, tenant_id, name, source, external_id)
   SELECT gen_random_uuid(), $1, 'Capteur ' || lpad(i::text, 5, '0'), 'direct', $2 || '-' || lpad(i::text, 5, '0')
   FROM generate_series(1, $3) i
   ON CONFLICT (source, external_id) DO NOTHING`,
  [tenant, o.tenant, o.devices],
);
const key = 'siot_' + randomBytes(32).toString('base64url');
await q(
  `INSERT INTO api_keys (id, tenant_id, name, prefix, key_hash) VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
  [
    tenant,
    `charge ${new Date().toISOString()}`,
    key.slice(0, 12),
    createHash('sha256').update(key).digest('hex'),
  ],
);
await q(`DROP TABLE IF EXISTS charge_devices`);
await q(
  `CREATE UNLOGGED TABLE charge_devices AS
  SELECT id, row_number() OVER (ORDER BY external_id) AS n FROM devices
  WHERE tenant_id = $1 ORDER BY external_id LIMIT $2`,
  [tenant, o.devices],
);
const workers = await Promise.all(
  Array.from({ length: o.jobs }, async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    return c;
  }),
);

const end = Math.floor(Date.now() / DAY) * DAY;
const start = end - o.days * DAY;
const perDay = (o.devices * 1440 * NAMES.length) / o.interval;
console.log(
  `${o.devices} objets × ${NAMES.length} grandeurs toutes les ${o.interval} min : ` +
    `${Math.round(perDay).toLocaleString('fr-FR')} mesures/jour, ` +
    `${Math.round((perDay * 365) / 1e6)} millions/an. ${o.days} jours à écrire.`,
);

/** Écrit un jour de mesures (et de trames s'il est dans la fenêtre conservée). */
async function writeDay(c, day) {
  // Valeurs réalistes : cycle journalier + bruit, arrondies comme un capteur.
  const r = await c.query(
    `INSERT INTO measurements (time, device_id, name, value_num)
     SELECT t + (d.n % $3) * interval '1 second', d.id, g.name,
       CASE g.name
         WHEN 'temperature' THEN round((27 + 5 * sin(extract(epoch FROM t) / 13751) + random())::numeric, 1)
         WHEN 'humidite' THEN round((70 - 15 * sin(extract(epoch FROM t) / 13751) + 3 * random())::numeric, 0)
         WHEN 'batterie' THEN round((3.6 - (extract(epoch FROM t) - $4) / 3.0e8)::numeric, 2)
         WHEN 'niveau' THEN round((120 + 40 * sin(extract(epoch FROM t) / 86400 + d.n) + 2 * random())::numeric, 1)
         ELSE round((1012 + 4 * sin(extract(epoch FROM t) / 43200) + random())::numeric, 1)
       END
     FROM generate_series(to_timestamp($1), to_timestamp($2) - interval '1 second', make_interval(mins => $5)) t
     CROSS JOIN charge_devices d
     CROSS JOIN unnest($6::text[]) g(name)
     ON CONFLICT DO NOTHING`,
    [
      day / 1000,
      (day + DAY) / 1000,
      o.interval * 60,
      start / 1000,
      o.interval,
      NAMES,
    ],
  );
  if (day >= end - o.uplinkDays * DAY) {
    await c.query(
      `INSERT INTO uplinks (time, message_id, device_id, received_at, protocol, transport, raw_payload)
       SELECT t + (d.n % $3) * interval '1 second', 'charge:' || d.n || ':' || extract(epoch FROM t)::bigint,
         d.id, t + (d.n % $3) * interval '1 second' + interval '2 seconds', 'lorawan',
         jsonb_build_object('protocol', 'lorawan', 'fPort', 2, 'fCnt', extract(epoch FROM t)::bigint / ($4 * 60),
           'spreadingFactor', 7 + d.n % 4, 'frequency', 868100000 + (d.n % 3) * 200000,
           'gateways', jsonb_build_array(jsonb_build_object('gatewayId', 'gw' || (d.n % 40),
             'rssi', -70 - (d.n % 50) - round(random() * 5), 'snr', round((9 - (d.n % 15) + random())::numeric, 1)))),
         encode(decode(substr(md5(random()::text), 1, 24), 'hex'), 'base64')
       FROM generate_series(to_timestamp($1), to_timestamp($2) - interval '1 second', make_interval(mins => $4)) t
       CROSS JOIN charge_devices d
       ON CONFLICT DO NOTHING`,
      [day / 1000, (day + DAY) / 1000, o.interval * 60, o.interval],
    );
  }
  return r.rowCount;
}

const t0 = Date.now();
let rows = 0;
let lastCompress = start;
let lastLog = 0;
for (let day = start; day < end; day += o.jobs * DAY) {
  const days = [];
  for (let k = 0; k < o.jobs && day + k * DAY < end; k++)
    days.push(day + k * DAY);
  const counts = await Promise.all(days.map((d, k) => writeDay(workers[k], d)));
  rows += counts.reduce((a, b) => a + b, 0);
  const written = days.at(-1) + DAY;
  // Comme la politique de compression : les morceaux de plus de 7 jours.
  if (written - lastCompress >= 7 * DAY) {
    lastCompress = written;
    for (const table of ['measurements', 'uplinks']) {
      await q(
        `SELECT compress_chunk(c, if_not_compressed => true)
         FROM show_chunks($1::regclass, older_than => to_timestamp($2)) c`,
        [table, written / 1000 - 8 * 86400],
      );
    }
  }
  const n = Math.round((written - start) / DAY);
  if (n - lastLog >= 20 || written >= end) {
    lastLog = n;
    const s = (Date.now() - t0) / 1000;
    console.log(
      `jour ${n}/${o.days} : ${(rows / 1e6).toFixed(1)} M mesures, ` +
        `${Math.round(rows / s).toLocaleString('fr-FR')} lignes/s en moyenne, ${Math.round(s)} s`,
    );
  }
}
await Promise.all(workers.map((c) => c.end()));

console.log('Calcul des agrégats continus…');
const a0 = Date.now();
await q(
  `CALL refresh_continuous_aggregate('measurements_hourly', NULL, now() - interval '1 hour')`,
);
await q(
  `CALL refresh_continuous_aggregate('measurements_daily', NULL, now() - interval '1 day')`,
);
// Comme les politiques de compression des agrégats (45 et 90 jours).
await q(
  `SELECT compress_chunk(c, if_not_compressed => true) FROM show_chunks('measurements_hourly', older_than => interval '45 days') c`,
);
await q(
  `SELECT compress_chunk(c, if_not_compressed => true) FROM show_chunks('measurements_daily', older_than => interval '90 days') c`,
);
const aggregateSeconds = Math.round((Date.now() - a0) / 1000);
await q('VACUUM ANALYZE');

const sizes = {};
for (const t of [
  'measurements',
  'uplinks',
  'measurements_hourly',
  'measurements_daily',
]) {
  const s = (
    await q(
      `SELECT hypertable_size($1::regclass) AS bytes, approximate_row_count($1::regclass) AS rows`,
      [t],
    )
  ).rows[0];
  sizes[t] = { bytes: Number(s.bytes), rows: Number(s.rows) };
}
for (const t of ['measurements', 'uplinks']) {
  const c = (
    await q(
      `SELECT sum(before_compression_total_bytes) AS before, sum(after_compression_total_bytes) AS after
       FROM chunk_compression_stats($1::regclass)`,
      [t],
    )
  ).rows[0];
  sizes[t].beforeCompression = Number(c.before);
  sizes[t].afterCompression = Number(c.after);
}
const dbSize = Number(
  (await q('SELECT pg_database_size(current_database()) AS b')).rows[0].b,
);
const devices = (
  await q('SELECT id FROM charge_devices ORDER BY n LIMIT 5')
).rows.map((r) => r.id);
await q('DROP TABLE charge_devices');

const result = {
  date: new Date().toISOString(),
  config: o,
  tenantId: tenant,
  sampleDevices: devices,
  measurements: rows,
  writeSeconds: Math.round((Date.now() - t0) / 1000) - aggregateSeconds,
  aggregateSeconds,
  sizes,
  databaseBytes: dbSize,
};
console.log('\nPlace occupée :');
for (const [t, s] of Object.entries(sizes)) {
  const ratio = s.afterCompression
    ? ` (compression ×${(s.beforeCompression / s.afterCompression).toFixed(1)})`
    : '';
  console.log(
    `  ${t.padEnd(20)} ${human(s.bytes).padStart(10)}  ${s.rows.toLocaleString('fr-FR')} lignes${ratio}`,
  );
}
console.log(`  base entière          ${human(dbSize)}`);
console.log(
  `\nClé API du locataire de charge (lecture et envoi direct) : ${key}`,
);
if (o.out)
  writeFileSync(o.out, JSON.stringify({ ...result, apiKey: key }, null, 2));
await db.end();
