// Test d'ingestion : envoie des messages en continu à l'API (envoi direct HTTP,
// même chemin d'enregistrement que MQTT et ChirpStack) à un débit fixé, et
// mesure le débit tenu et le temps de réponse.
//
//   node scripts/charge/ingest.mjs --url http://127.0.0.1:3000 --key siot_… \
//     --rate 100 --duration 300 --devices 2000
//
// Le débit moyen visé par 350 millions de mesures par an (5 par message) est
// d'environ 2,2 messages/s ; --rate 100 représente 45 fois cette moyenne.
import { writeFileSync } from 'node:fs';
import { options, summary } from './common.mjs';

const o = options({
  url: 'http://127.0.0.1:3000',
  key: process.env.CHARGE_API_KEY ?? '',
  rate: 100, // messages par seconde
  duration: 60, // secondes
  devices: 2000,
  tenant: 'charge',
  concurrency: 64, // requêtes en vol au plus
  out: '',
});
if (!o.key) throw new Error('--key (clé API du locataire de charge) requis');

const endpoint = `${o.url}/api/v1/ingest/direct`;
const latencies = [];
const statuses = new Map();
let inFlight = 0;
let skipped = 0;
let seq = 0;
const run = Date.now().toString(36);

async function send() {
  const i = seq++;
  const n = (i % o.devices) + 1;
  const body = {
    deviceId: `${o.tenant}-${String(n).padStart(5, '0')}`,
    messageId: `ingest-${run}-${i}`,
    measurements: {
      temperature: Math.round((27 + Math.random() * 5) * 10) / 10,
      humidite: Math.round(60 + Math.random() * 20),
      batterie: 3.6,
      niveau: Math.round(Math.random() * 2000) / 10,
      pression: 1012,
    },
  };
  const t = performance.now();
  inFlight++;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': o.key },
      body: JSON.stringify(body),
    });
    await res.arrayBuffer();
    statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
  } catch (e) {
    statuses.set(
      String(e.cause?.code ?? e.message),
      (statuses.get(String(e.cause?.code ?? e.message)) ?? 0) + 1,
    );
  } finally {
    inFlight--;
    latencies.push(performance.now() - t);
  }
}

console.log(`${o.rate} messages/s pendant ${o.duration} s vers ${endpoint}…`);
const start = performance.now();
const total = o.rate * o.duration;
const pending = [];
for (let k = 0; k < total; k++) {
  // Envoi à cadence fixe (boucle ouverte) : un serveur lent ne ralentit pas l'envoi.
  const due = start + (k * 1000) / o.rate;
  const wait = due - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (inFlight >= o.concurrency) {
    skipped++;
    continue;
  }
  pending.push(send());
  if (k > 0 && k % (o.rate * 10) === 0) {
    const s = summary(latencies.slice(-o.rate * 10));
    console.log(
      `  ${Math.round((performance.now() - start) / 1000)} s : p50 ${s.p50} ms, p95 ${s.p95} ms, en vol ${inFlight}`,
    );
  }
}
await Promise.all(pending);
const seconds = (performance.now() - start) / 1000;
const accepted = statuses.get(202) ?? 0;
const result = {
  date: new Date().toISOString(),
  config: { ...o, key: undefined },
  sent: latencies.length,
  accepted,
  skipped,
  statuses: Object.fromEntries(statuses),
  achievedRate: Math.round((accepted / seconds) * 10) / 10,
  measurementsPerYearAtThisRate: Math.round(
    (accepted / seconds) * 5 * 365 * 86400,
  ),
  latencyMs: summary(latencies),
};
console.log(JSON.stringify(result, null, 2));
if (o.out) writeFileSync(o.out, JSON.stringify(result, null, 2));
