// Temps de réponse de lecture sur une base remplie par volume.mjs : dernières
// valeurs, courbes sur 1 jour, 7 jours, 30 jours et 1 an, vue d'ensemble des
// objets du locataire et export CSV d'un mois.
//
//   node scripts/charge/queries.mjs --url http://127.0.0.1:3000 --key siot_… \
//     --volume charge-volume.json --repeat 20
import { readFileSync, writeFileSync } from 'node:fs';
import { options, summary } from './common.mjs';

const o = options({
  url: 'http://127.0.0.1:3000',
  key: process.env.CHARGE_API_KEY ?? '',
  volume: 'charge-volume.json',
  repeat: 20,
  end: '', // fin des données (ISO) si la base ne va pas jusqu'à aujourd'hui
  out: '',
});
const volume = JSON.parse(readFileSync(o.volume, 'utf8'));
const key = o.key || volume.apiKey;
const devices = volume.sampleDevices;
const DAY = 86_400_000;
const now = o.end ? Date.parse(o.end) : Date.now();
const iso = (t) => new Date(t).toISOString();

const cases = [
  ['Dernières valeurs d’un objet', (d) => `/devices/${d}/measurements/latest`],
  [
    'Courbe 24 h (brut)',
    (d) =>
      `/devices/${d}/measurements/series?name=temperature&from=${iso(now - DAY)}&to=${iso(now)}`,
  ],
  [
    'Courbe 7 jours (horaire)',
    (d) =>
      `/devices/${d}/measurements/series?name=temperature&from=${iso(now - 7 * DAY)}&to=${iso(now)}`,
  ],
  [
    'Courbe 30 jours (horaire)',
    (d) =>
      `/devices/${d}/measurements/series?name=temperature&from=${iso(now - 30 * DAY)}&to=${iso(now)}`,
  ],
  [
    'Courbe 1 an (journalier)',
    (d) =>
      `/devices/${d}/measurements/series?name=temperature&from=${iso(now - 365 * DAY)}&to=${iso(now)}`,
  ],
  [
    '100 dernières mesures brutes',
    (d) => `/devices/${d}/measurements?limit=100`,
  ],
  [
    'Vue d’ensemble du locataire (2 000 objets)',
    () => `/tenants/${volume.tenantId}/devices/overview`,
  ],
];

const results = [];
for (const [label, path] of cases) {
  const times = [];
  let status = 0;
  for (let i = 0; i < o.repeat; i++) {
    const url = `${o.url}/api/v1${path(devices[i % devices.length])}`;
    const t = performance.now();
    const res = await fetch(url, { headers: { 'x-api-key': key } });
    await res.arrayBuffer();
    times.push(performance.now() - t);
    status = res.status;
    if (!res.ok) break;
  }
  const s = summary(times);
  results.push({ label, status, ...s });
  console.log(
    `${label.padEnd(44)} ${String(status).padEnd(4)} médiane ${String(s.p50).padStart(7)} ms   p95 ${String(s.p95).padStart(7)} ms`,
  );
}
if (o.out)
  writeFileSync(
    o.out,
    JSON.stringify({ date: new Date().toISOString(), results }, null, 2),
  );
