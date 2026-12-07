/**
 * Données de démonstration : un espace « demo », un compte opérateur et des
 * objets avec 30 jours de mesures, pour voir l'interface sans matériel.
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
      'battery.voltage': 3.61,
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
      'battery.voltage': 3.42,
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
      'battery.voltage': 3.55,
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
      'battery.voltage': 3.12,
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
      'battery.voltage': 3.58,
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

await prisma.tenant.deleteMany({ where: { slug: 'demo' } });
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
  await prisma.uplink.create({
    data: {
      time: last,
      messageId: `demo:${d.externalId}:${last.getTime()}`,
      deviceId: device.id,
      receivedAt: last,
      protocol: d.source === 'chirpstack' ? 'lorawan' : 'mqtt',
      transport:
        d.source === 'chirpstack'
          ? {
              protocol: 'lorawan',
              devEui: d.externalId,
              spreadingFactor: 9,
              gateways: [{ gatewayId: 'demo-gw', rssi: d.rssi, snr: d.snr }],
            }
          : { protocol: 'mqtt' },
    },
  });
  console.log(`${d.name} : ${rows.length} mesures`);
}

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
    operator: 'gt',
    threshold: 6,
    smsTo: ['+2290100000000'],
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
    smsTo: ['+2290100000000'],
    emailTo: ['astreinte@exemple.bj'],
  },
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
    },
    {
      tenantId: tenant.id,
      ruleId: cold.id,
      deviceId: created.get('a840410001810002')!,
      severity: 'CRITICAL',
      status: 'RESOLVED',
      value: 6.4,
      message:
        '[SinusIoT] Critique : Chambre froide marché Dantokpa, temperature = 6,4 (seuil > 6, Chaîne du froid).',
      openedAt: new Date(now - 30 * hour),
      acknowledgedAt: new Date(now - 29.8 * hour),
      acknowledgedById: user.id,
      resolvedAt: new Date(now - 29 * hour),
    },
  ],
});
void silence;

console.log(`\nConnexion : ${EMAIL} / ${PASSWORD}`);
await prisma.$disconnect();
