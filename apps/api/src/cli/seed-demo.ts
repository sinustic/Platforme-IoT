/**
 * Données de démonstration : un espace « demo », un compte opérateur, des
 * objets avec 30 jours de mesures et des passerelles, pour voir l'interface
 * sans matériel.
 *
 *   npm run seed:demo -w @sinusiot/api
 *
 * Développement uniquement : l'espace « demo » est effacé puis recréé.
 */
import { existsSync } from 'node:fs';
import { hashPassword } from '../auth/password.js';
import { PrismaService } from '../prisma/prisma.service.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.NODE_ENV === 'production') {
  console.error('seed:demo est réservé au développement');
  process.exit(1);
}

const EMAIL = 'demo@sinusiot.local';
const NETWORK_EMAIL = 'reseau@sinusiot.local';
const PASSWORD = process.env.SINUSIOT_DEMO_PASSWORD ?? 'demo-sinusiot';
const DAYS = 30;
const STEP_MIN = 20;
const now = Date.now();

type Gen = (t: number, i: number) => Record<string, number | boolean>;
const day = (t: number) => (t / 86400_000) * 2 * Math.PI;
const noise = (a: number) => (Math.random() - 0.5) * a;

interface DemoDevice {
  name: string;
  source: 'chirpstack' | 'direct';
  externalId: string;
  at: [number, number] | null;
  /** Minutes depuis le dernier message (null : jamais vu). */
  lastMin: number | null;
  enabled?: boolean;
  rssi?: number;
  snr?: number;
  gen: Gen;
}

const devices: DemoDevice[] = [
  {
    name: 'Château d’eau Akpakpa',
    source: 'chirpstack',
    externalId: 'a840410001810001',
    at: [6.3703, 2.4562],
    lastMin: 8,
    rssi: -98,
    snr: 7.5,
    gen: (t) => ({
      water_level: 6.2 + 1.4 * Math.sin(day(t)) + noise(0.2),
      'battery.voltage': 3.61 + (0.0004 * (now - t)) / 86400_000,
    }),
  },
  {
    name: 'Chambre froide marché Dantokpa',
    source: 'chirpstack',
    externalId: 'a840410001810002',
    at: [6.3722, 2.4314],
    lastMin: 3,
    rssi: -104,
    snr: 2.1,
    gen: (t) => ({
      temperature: 3.8 + 0.9 * Math.sin(day(t) * 3) + noise(0.4),
      humidity: 82 + noise(6),
      door_open: Math.random() < 0.05,
      'battery.voltage': 3.42 + (0.0003 * (now - t)) / 86400_000,
    }),
  },
  {
    name: 'Station météo Porto-Novo',
    source: 'chirpstack',
    externalId: 'a840410001810003',
    at: [6.4969, 2.6289],
    lastMin: 14,
    rssi: -112,
    snr: -3.4,
    gen: (t) => ({
      temperature: 28 + 3.5 * Math.sin(day(t) - 2) + noise(0.8),
      humidity: 76 - 12 * Math.sin(day(t) - 2) + noise(4),
      rain_mm: Math.random() < 0.04 ? Math.round(Math.random() * 120) / 10 : 0,
      'battery.voltage': 3.55 + (0.0004 * (now - t)) / 86400_000,
    }),
  },
  {
    name: 'Compteur électrique mairie Abomey-Calavi',
    source: 'direct',
    externalId: 'compteur-calavi-01',
    at: [6.4485, 2.3557],
    lastMin: 2,
    gen: (t, i) => ({
      energy_kwh: 18400 + i * 1.8 + noise(0.2),
      power_kw: 4 + 3 * Math.max(0, Math.sin(day(t) - 1.5)) + noise(0.5),
    }),
  },
  {
    name: 'Pompe solaire Bohicon',
    source: 'direct',
    externalId: 'pompe-bohicon',
    at: [7.1782, 2.0667],
    lastMin: 60 * 9,
    gen: (t) => ({
      debit_m3h: Math.max(0, 5 * Math.sin(day(t) - 1.6) + noise(0.6)),
      battery: 64,
    }),
  },
  {
    name: 'Niveau rivière Ouémé',
    source: 'chirpstack',
    externalId: 'a840410001810006',
    at: [7.0389, 2.5306],
    lastMin: 31,
    rssi: -118,
    snr: -12.5,
    gen: (t) => ({
      water_level: 2.4 + 0.02 * ((now - t) / -86400_000 + DAYS) + noise(0.05),
      'battery.voltage': 3.12 + (0.0006 * (now - t)) / 86400_000,
      'battery.low': true,
    }),
  },
  {
    name: 'Entrepôt Parakou',
    source: 'chirpstack',
    externalId: 'a840410001810007',
    at: [9.3372, 2.6303],
    lastMin: 11,
    rssi: -91,
    snr: 9.0,
    gen: (t) => ({
      temperature: 31 + 4 * Math.sin(day(t) - 2) + noise(0.5),
      humidity: 48 + noise(5),
      'battery.voltage': 3.58 + (0.00035 * (now - t)) / 86400_000,
      smoke: false,
    }),
  },
  {
    name: 'Capteur parking Ganhi',
    source: 'chirpstack',
    externalId: 'a840410001810008',
    at: null,
    lastMin: null,
    gen: () => ({}),
  },
  {
    name: 'Ancienne sonde Godomey',
    source: 'direct',
    externalId: 'sonde-godomey',
    at: [6.4118, 2.3412],
    lastMin: 60 * 24 * 12,
    enabled: false,
    gen: (t) => ({ temperature: 27 + noise(1) }),
  },
];

const prisma = new PrismaService();
await prisma.$connect();

// Les mesures et trames (hypertables, sans clé étrangère) partent avec les objets.
const DEMO_SLUGS = {
  OR: [{ slug: 'demo' }, { slug: { startsWith: 'demo-univ' } }],
};
const previous = (
  await prisma.device.findMany({
    where: { tenant: DEMO_SLUGS },
    select: { id: true },
  })
).map((d) => d.id);
await prisma.measurement.deleteMany({ where: { deviceId: { in: previous } } });
await prisma.uplink.deleteMany({ where: { deviceId: { in: previous } } });
// Les sous-espaces d'abord : un parent ne peut pas partir avant eux.
await prisma.tenant.deleteMany({
  where: { slug: { startsWith: 'demo-univ-' } },
});
await prisma.tenant.deleteMany({ where: DEMO_SLUGS });
const tenant = await prisma.tenant.create({
  data: { slug: 'demo', name: 'Espace de démonstration' },
});
const user = await prisma.user.upsert({
  where: { email: EMAIL },
  create: {
    email: EMAIL,
    name: 'Démo',
    passwordHash: await hashPassword(PASSWORD),
  },
  update: { passwordHash: await hashPassword(PASSWORD) },
});
await prisma.membership.create({
  data: { userId: user.id, tenantId: tenant.id, role: 'OPERATOR' },
});
// Opérateur de la plateforme : voit en plus la supervision du réseau.
await prisma.user.upsert({
  where: { email: NETWORK_EMAIL },
  create: {
    email: NETWORK_EMAIL,
    name: 'Opérateur réseau',
    isSuperAdmin: true,
    passwordHash: await hashPassword(PASSWORD),
  },
  update: { passwordHash: await hashPassword(PASSWORD), isSuperAdmin: true },
});

// Passerelles du réseau : normalement synchronisées depuis ChirpStack.
const GW = {
  cotonou: 'b827ebfffe000001',
  portoNovo: 'b827ebfffe000002',
  bohicon: 'b827ebfffe000003',
  parakou: 'b827ebfffe000004',
  natitingou: 'b827ebfffe000005',
};
const minute = 60_000;
/** La passerelle de Bohicon ne répond plus depuis 47 min. */
const BOHICON_DOWN_SINCE = now - 47 * minute;

/** Passerelles qui entendent chaque objet LoRaWAN, avec leur niveau de réception moyen. */
const coverage: Record<
  string,
  Array<{ gw: string; rssi: number; snr: number }>
> = {
  a840410001810001: [
    { gw: GW.cotonou, rssi: -98, snr: 7.5 },
    { gw: GW.portoNovo, rssi: -114, snr: -4 },
  ],
  a840410001810002: [{ gw: GW.cotonou, rssi: -104, snr: 2.1 }],
  a840410001810003: [
    { gw: GW.portoNovo, rssi: -112, snr: -3.4 },
    { gw: GW.cotonou, rssi: -119, snr: -11 },
  ],
  a840410001810006: [
    { gw: GW.bohicon, rssi: -118, snr: -12.5 },
    { gw: GW.portoNovo, rssi: -121, snr: -15 },
  ],
  a840410001810007: [{ gw: GW.parakou, rssi: -91, snr: 9 }],
};
const sfFor = (snr: number) => (snr > 5 ? 7 : snr > 0 ? 9 : snr > -8 ? 10 : 12);
const UPLINK_DAYS = 7;

/** Trames des 7 derniers jours, avec les passerelles qui les ont reçues. */
async function createUplinks(d: DemoDevice, deviceId: string, last: Date) {
  const data = [];
  const steps = Math.floor((UPLINK_DAYS * 1440) / STEP_MIN);
  for (let i = 0; i <= steps; i++) {
    const t = last.getTime() - (steps - i) * STEP_MIN * minute;
    if (d.source !== 'chirpstack') {
      data.push({ t, transport: { protocol: 'mqtt' }, protocol: 'mqtt' });
      continue;
    }
    const heard = (coverage[d.externalId] ?? [])
      .filter((c) => !(c.gw === GW.bohicon && t >= BOHICON_DOWN_SINCE))
      .map((c) => ({
        gatewayId: c.gw,
        rssi: Math.round(c.rssi + noise(6)),
        snr: Math.round((c.snr + noise(3)) * 10) / 10,
      }));
    if (!heard.length) continue;
    // Environ 3 % de trames perdues en radio (le compteur fCnt avance quand même).
    if ((i * 7 + Number.parseInt(d.externalId.slice(-2), 16)) % 37 === 0)
      continue;
    const best = Math.max(...heard.map((h) => h.snr));
    data.push({
      t,
      protocol: 'lorawan',
      transport: {
        protocol: 'lorawan',
        devEui: d.externalId,
        fCnt: i,
        spreadingFactor: sfFor(best),
        gateways: heard,
      },
    });
  }
  await prisma.uplink.createMany({
    data: data.map((u) => ({
      time: new Date(u.t),
      messageId: `demo:${d.externalId}:${u.t}`,
      deviceId,
      receivedAt: new Date(u.t),
      protocol: u.protocol,
      transport: u.transport,
    })),
    skipDuplicates: true,
  });
}

await prisma.gateway.deleteMany({ where: { id: { in: Object.values(GW) } } });
await prisma.gateway.createMany({
  data: [
    {
      id: GW.cotonou,
      name: 'Cotonou Ganhi',
      latitude: 6.3654,
      longitude: 2.4183,
      state: 'ONLINE',
      createdAt: new Date(now - 60 * 86400_000),
      lastSeenAt: new Date(now - 20_000),
      stateSince: new Date(now - 3 * 86400_000),
    },
    {
      id: GW.portoNovo,
      name: 'Porto-Novo Ouando',
      latitude: 6.5023,
      longitude: 2.6036,
      state: 'ONLINE',
      createdAt: new Date(now - 60 * 86400_000),
      lastSeenAt: new Date(now - 12_000),
      stateSince: new Date(now - 9 * 86400_000),
    },
    {
      id: GW.bohicon,
      name: 'Bohicon gare',
      latitude: 7.1782,
      longitude: 2.0667,
      state: 'OFFLINE',
      createdAt: new Date(now - 60 * 86400_000),
      lastSeenAt: new Date(BOHICON_DOWN_SINCE),
      stateSince: new Date(BOHICON_DOWN_SINCE + 3 * minute),
    },
    {
      id: GW.parakou,
      name: 'Parakou château d’eau',
      latitude: 9.3401,
      longitude: 2.6202,
      state: 'ONLINE',
      createdAt: new Date(now - 60 * 86400_000),
      lastSeenAt: new Date(now - 25_000),
      stateSince: new Date(now - 26 * 3600_000),
    },
    {
      id: GW.natitingou,
      name: 'Natitingou (en installation)',
      latitude: 10.3042,
      longitude: 1.3796,
      state: 'NEVER_SEEN',
      createdAt: new Date(now - 60 * 86400_000),
      stateSince: new Date(now - 2 * 86400_000),
    },
  ],
});
await prisma.gatewayIncident.createMany({
  data: [
    { gatewayId: GW.bohicon, startedAt: new Date(BOHICON_DOWN_SINCE) },
    {
      gatewayId: GW.parakou,
      startedAt: new Date(now - 28 * 3600_000),
      endedAt: new Date(now - 26 * 3600_000),
    },
    {
      gatewayId: GW.cotonou,
      startedAt: new Date(now - 74 * 3600_000),
      endedAt: new Date(now - 73.7 * 3600_000),
    },
  ],
});

const created = new Map<string, string>();
for (const d of devices) {
  const last = d.lastMin === null ? null : new Date(now - d.lastMin * 60_000);
  const device = await prisma.device.create({
    data: {
      tenantId: tenant.id,
      name: d.name,
      source: d.source,
      externalId: d.externalId,
      enabled: d.enabled ?? true,
      latitude: d.at?.[0] ?? null,
      longitude: d.at?.[1] ?? null,
      lastSeenAt: last,
    },
  });
  created.set(d.externalId, device.id);
  if (!last) continue;

  const rows: Array<{
    time: Date;
    deviceId: string;
    name: string;
    valueNum?: number;
    valueBool?: boolean;
  }> = [];
  const steps = Math.floor((DAYS * 1440) / STEP_MIN);
  for (let i = 0; i <= steps; i++) {
    const t = last.getTime() - (steps - i) * STEP_MIN * 60_000;
    for (const [name, value] of Object.entries(d.gen(t, i))) {
      rows.push(
        typeof value === 'boolean'
          ? { time: new Date(t), deviceId: device.id, name, valueBool: value }
          : {
              time: new Date(t),
              deviceId: device.id,
              name,
              valueNum: Math.round(value * 100) / 100,
            },
      );
    }
  }
  for (let i = 0; i < rows.length; i += 5000) {
    await prisma.measurement.createMany({
      data: rows.slice(i, i + 5000),
      skipDuplicates: true,
    });
  }
  await createUplinks(d, device.id, last);
  console.log(`${d.name} : ${rows.length} mesures`);
}

// Mappeur de terrain : trois tournées de mesure (Cotonou, route de Porto-Novo,
// Abomey-Calavi) pour la carte de couverture. Niveau reçu simulé d'après la
// distance aux passerelles (≈ -95 dBm à 1 km, -30 dB par décade).
const ROUTES: Array<{ daysAgo: number; path: Array<[number, number]> }> = [
  {
    daysAgo: 1,
    path: [
      [6.3533, 2.3912],
      [6.3654, 2.4183],
      [6.3703, 2.4562],
      [6.3829, 2.4781],
      [6.4105, 2.5287],
      [6.4566, 2.5853],
      [6.4969, 2.6289],
    ],
  },
  {
    daysAgo: 3,
    path: [
      [6.3654, 2.4183],
      [6.3794, 2.3934],
      [6.4102, 2.3615],
      [6.4489, 2.3445],
      [6.4935, 2.3402],
      [6.5512, 2.3301],
    ],
  },
  {
    daysAgo: 5,
    path: [
      [6.3488, 2.4006],
      [6.3591, 2.4378],
      [6.3712, 2.4105],
      [6.3561, 2.3801],
      [6.3683, 2.3602],
      [6.3488, 2.4006],
    ],
  },
];
const located = [
  { id: GW.cotonou, at: [6.3654, 2.4183] },
  { id: GW.portoNovo, at: [6.5023, 2.6036] },
] as const;
const km = (a: readonly number[], b: readonly number[]) => {
  const dLat = (b[0] - a[0]) * 111.32;
  const dLon = (b[1] - a[1]) * 111.32 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
};
const mapper = await prisma.device.create({
  data: {
    tenantId: tenant.id,
    name: 'Mappeur de terrain',
    source: 'chirpstack',
    externalId: 'a840410001810099',
    lastSeenAt: new Date(now - 26 * 3600_000),
  },
});
const mapperRows: Array<{
  time: Date;
  deviceId: string;
  name: string;
  valueNum: number;
}> = [];
const mapperUplinks = [];
let fCnt = 0;
for (const route of ROUTES) {
  let t = now - route.daysAgo * 86400_000 - 2 * 3600_000;
  for (let s = 0; s < route.path.length - 1; s++) {
    const [a, b] = [route.path[s], route.path[s + 1]];
    const n = Math.max(1, Math.round(km(a, b) / 0.12)); // un point tous les ~120 m
    for (let k = 0; k < n; k++) {
      const p: [number, number] = [
        a[0] + ((b[0] - a[0]) * k) / n + noise(0.0006),
        a[1] + ((b[1] - a[1]) * k) / n + noise(0.0006),
      ];
      t += 15_000;
      const heard = located
        .map((g) => {
          const d = Math.max(km(p, g.at), 0.05);
          const rssi = Math.round(-95 - 30 * Math.log10(d) + noise(8));
          const snr = Math.round(Math.min(10, rssi + 117 + noise(3)) * 10) / 10;
          return { gatewayId: g.id, rssi, snr };
        })
        .filter((h) => h.snr > -19 && h.rssi > -132);
      if (!heard.length) continue;
      const time = new Date(t);
      mapperRows.push(
        {
          time,
          deviceId: mapper.id,
          name: 'latitude',
          valueNum: Math.round(p[0] * 1e6) / 1e6,
        },
        {
          time,
          deviceId: mapper.id,
          name: 'longitude',
          valueNum: Math.round(p[1] * 1e6) / 1e6,
        },
        { time, deviceId: mapper.id, name: 'battery.voltage', valueNum: 4.05 },
      );
      mapperUplinks.push({
        time,
        messageId: `demo:mapper:${t}`,
        deviceId: mapper.id,
        receivedAt: time,
        protocol: 'lorawan',
        transport: {
          protocol: 'lorawan',
          devEui: 'a840410001810099',
          fCnt: fCnt++,
          spreadingFactor: sfFor(Math.max(...heard.map((h) => h.snr))),
          frequencyHz: 868_100_000,
          gateways: heard,
        },
      });
    }
  }
}
await prisma.measurement.createMany({ data: mapperRows, skipDuplicates: true });
await prisma.uplink.createMany({ data: mapperUplinks, skipDuplicates: true });
console.log(
  `Mappeur de terrain : ${mapperUplinks.length} points de couverture`,
);

// Règles et alertes : la détection des objets muets s'ajoutera dès que l'API tourne.
const silence = await prisma.alertRule.create({
  data: {
    tenantId: tenant.id,
    name: 'Objet muet',
    kind: 'SILENCE',
    silenceMinutes: 360,
    emailTo: ['astreinte@exemple.bj'],
  },
});
const cold = await prisma.alertRule.create({
  data: {
    tenantId: tenant.id,
    deviceId: created.get('a840410001810002'),
    name: 'Chaîne du froid',
    kind: 'THRESHOLD',
    severity: 'CRITICAL',
    measurement: 'temperature',
    operator: 'outside',
    threshold: 2,
    thresholdHigh: 6,
    durationMinutes: 30,
    hysteresis: 0.3,
    smsTo: ['+2290100000000'],
    lastTestAt: new Date(now - 26 * 3600_000),
    lastTestOk: true,
  },
});
const flood = await prisma.alertRule.create({
  data: {
    tenantId: tenant.id,
    deviceId: created.get('a840410001810006'),
    name: 'Crue',
    kind: 'THRESHOLD',
    severity: 'CRITICAL',
    measurement: 'water_level',
    operator: 'gte',
    threshold: 2.9,
    hysteresis: 0.1,
    smsTo: ['+2290100000000'],
    emailTo: ['astreinte@exemple.bj'],
    repeatMinutes: 15,
    maxRepeats: 3,
    escalateSmsTo: ['+2290100000001'],
  },
});
await prisma.alertRule.createMany({
  data: [
    {
      tenantId: tenant.id,
      deviceId: created.get('a840410001810006'),
      name: 'Montée rapide des eaux',
      kind: 'RATE',
      severity: 'WARNING',
      measurement: 'water_level',
      operator: 'gt',
      threshold: 0.2,
      windowMinutes: 60,
      smsTo: ['+2290100000000'],
    },
    {
      tenantId: tenant.id,
      deviceId: created.get('a840410001810007'),
      name: 'Départ de feu',
      kind: 'STATE',
      severity: 'CRITICAL',
      measurement: 'smoke',
      stateValue: 'true',
      smsTo: ['+2290100000000'],
      repeatMinutes: 10,
      maxRepeats: 5,
      escalateSmsTo: ['+2290100000002'],
    },
  ],
});
const hour = 3600_000;
await prisma.alert.createMany({
  data: [
    {
      tenantId: tenant.id,
      ruleId: flood.id,
      deviceId: created.get('a840410001810006')!,
      severity: 'CRITICAL',
      value: 2.93,
      message:
        '[SinusIoT] Critique : Niveau rivière Ouémé, water_level = 2,93 (seuil ≥ 2,9, Crue).',
      openedAt: new Date(now - 2 * hour),
      reminderCount: 3,
      lastNotifiedAt: new Date(now - 1.25 * hour),
    },
    {
      tenantId: tenant.id,
      ruleId: cold.id,
      deviceId: created.get('a840410001810002')!,
      severity: 'CRITICAL',
      status: 'RESOLVED',
      value: 6.4,
      message:
        '[SinusIoT] Critique : Chambre froide marché Dantokpa, temperature = 6,4 depuis 32 min (plage 2 à 6, Chaîne du froid).',
      openedAt: new Date(now - 30 * hour),
      acknowledgedAt: new Date(now - 29.8 * hour),
      acknowledgedById: user.id,
      resolvedAt: new Date(now - 29 * hour),
    },
  ],
});
void silence;

// SMS envoyés à l'ouverture des alertes de seuil : délais mesurés par l'écran Qualité.
const thresholdAlerts = await prisma.alert.findMany({
  where: { tenantId: tenant.id, rule: { measurement: { not: null } } },
  include: { rule: true },
});
for (const [i, a] of thresholdAlerts.entries()) {
  // La mesure déclenchante, puis le SMS moins de deux minutes plus tard.
  const measuredAt = new Date(a.openedAt.getTime() - (20 + 9 * i) * 1000);
  await prisma.measurement.create({
    data: {
      time: measuredAt,
      deviceId: a.deviceId,
      name: a.rule.measurement!,
      valueNum: a.value,
    },
  });
  await prisma.notification.createMany({
    data: a.rule.smsTo.map((to) => ({
      alertId: a.id,
      channel: 'SMS' as const,
      to,
      event: 'opened',
      ok: true,
      route: 'platform',
      sentAt: new Date(a.openedAt.getTime() + (24 + 17 * i) * 1000),
    })),
  });
}

// Données ouvertes et intégrations.
await prisma.device.update({
  where: { id: created.get('a840410001810003')! },
  data: { isPublic: true },
});
const hook = await prisma.webhook.create({
  data: {
    tenantId: tenant.id,
    name: 'Tableau de bord de la mairie',
    url: 'https://tableau.exemple.bj/sinusiot',
    secret: 'whsec_demo_non_secret',
    events: ['measurement', 'alert'],
    lastSuccessAt: new Date(now - 4 * minute),
  },
});
await prisma.webhookDelivery.createMany({
  data: [
    ...[4, 24, 44].map((m) => ({
      webhookId: hook.id,
      event: 'measurement.received',
      payload: {},
      status: 'SUCCEEDED' as const,
      attempts: 1,
      lastStatusCode: 200,
      createdAt: new Date(now - m * minute),
      deliveredAt: new Date(now - m * minute + 800),
    })),
    {
      webhookId: hook.id,
      event: 'alert.opened',
      payload: {},
      status: 'SUCCEEDED' as const,
      attempts: 2,
      lastStatusCode: 200,
      createdAt: new Date(now - 2 * hour),
      deliveredAt: new Date(now - 2 * hour + 31_000),
    },
  ],
});

// Tableau de bord partagé en lecture seule (lien /partage/<jeton>, sans compte).
await prisma.dashboardShare.create({
  data: {
    tenantId: tenant.id,
    title: 'Eau et météo de la commune',
    description:
      'Niveaux d’eau et relevés météo transmis à la mairie, actualisés chaque minute.',
    token: 'demo-partage-mairie-000000000000',
    deviceIds: ['a840410001810006', 'a840410001810001', 'a840410001810003'].map(
      (eui) => created.get(eui)!,
    ),
    measurements: ['water_level', 'temperature', 'humidity', 'rain_mm'],
    viewCount: 12,
    lastViewedAt: new Date(now - 25 * minute),
  },
});

// Université avec un sous-espace par cours ; le compte démo en est administrateur.
const univ = await prisma.tenant.create({
  data: {
    slug: 'demo-univ',
    name: 'Université (démo)',
    maxDevices: 60,
    maxSubtenants: 10,
    smsQuotaMonthly: 200,
  },
});
await prisma.membership.create({
  data: { userId: user.id, tenantId: univ.id, role: 'ADMIN' },
});
const courses = [
  { slug: 'iot-l3', name: 'Cours IoT, licence 3', maxDevices: 20, devices: 6 },
  {
    slug: 'reseaux-m1',
    name: 'Réseaux LPWAN, master 1',
    maxDevices: 15,
    devices: 4,
  },
  {
    slug: 'agro-capteurs',
    name: 'Projet capteurs agricoles',
    maxDevices: null,
    devices: 2,
  },
];
const studentHash = await hashPassword(PASSWORD);
for (const [ci, c] of courses.entries()) {
  const sub = await prisma.tenant.create({
    data: {
      slug: `demo-univ-${c.slug}`,
      name: c.name,
      parentId: univ.id,
      maxDevices: c.maxDevices,
    },
  });
  await prisma.device.createMany({
    data: Array.from({ length: c.devices }, (_, i) => ({
      tenantId: sub.id,
      name: `Capteur TP ${i + 1}`,
      source: 'direct',
      externalId: `demo-univ-${ci}-${i + 1}`,
    })),
  });
  for (let i = 1; i <= 3 + ci; i++) {
    const email = `etudiant${ci + 1}${i}@univ.sinusiot.local`;
    const student = await prisma.user.upsert({
      where: { email },
      create: {
        email,
        name: `Étudiant ${ci + 1}.${i}`,
        passwordHash: studentHash,
      },
      update: {},
    });
    await prisma.membership.create({
      data: { userId: student.id, tenantId: sub.id, role: 'OPERATOR' },
    });
  }
  if (ci === 0) {
    // Quelques SMS de la plateforme ce mois-ci, pour la jauge du forfait.
    const rule = await prisma.alertRule.create({
      data: {
        tenantId: sub.id,
        name: 'Température de la salle TP',
        kind: 'THRESHOLD',
        measurement: 'temperature',
        operator: 'gt',
        threshold: 35,
        smsTo: ['+22901000000'],
      },
    });
    const tp = await prisma.device.findFirstOrThrow({
      where: { tenantId: sub.id },
    });
    const alert = await prisma.alert.create({
      data: {
        tenantId: sub.id,
        ruleId: rule.id,
        deviceId: tp.id,
        severity: 'WARNING',
        status: 'RESOLVED',
        value: 36.2,
        message:
          '[SinusIoT] Attention : salle TP, temperature = 36,2 (seuil > 35).',
        openedAt: new Date(now - 3 * hour),
        resolvedAt: new Date(now - 2 * hour),
      },
    });
    const monthStart = Date.UTC(
      new Date(now).getUTCFullYear(),
      new Date(now).getUTCMonth(),
      1,
    );
    await prisma.notification.createMany({
      data: Array.from({ length: 37 }, (_, i) => ({
        alertId: alert.id,
        channel: 'SMS' as const,
        to: '+22901000000',
        event: i % 2 ? 'resolved' : 'opened',
        ok: true,
        route: 'platform',
        sentAt: new Date(Math.max(monthStart, now - (i + 1) * 3 * hour)),
      })),
    });
  }
}

console.log(`\nConnexion : ${EMAIL} / ${PASSWORD}`);
console.log('Tableau partagé : /partage/demo-partage-mairie-000000000000');
console.log(`Supervision réseau : ${NETWORK_EMAIL} / ${PASSWORD}`);
await prisma.$disconnect();
