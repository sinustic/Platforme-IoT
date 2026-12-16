import { csvLine, csvText, type CsvDialect } from '../measurements/csv.js';
import type { UsageReport } from './usage.service.js';

const HEADER = [
  'mois',
  'espace',
  'identifiant',
  'offre',
  'statut',
  'comptage',
  'objets_enregistres',
  'objets_non_desactives',
  'objets_actifs',
  'objets_factures',
  'messages',
  'sms_plateforme',
  'prix_objet',
  'forfait',
  'sms_factures',
  'prix_sms',
  'montant_objets',
  'montant_sms',
  'total_fcfa',
];

/** Une ligne par espace principal, montants entiers en FCFA. BOM pour Excel. */
export function usageCsv(reports: UsageReport[], dialect: CsvDialect): string {
  const n = (v: number) => String(v);
  const lines = reports.map((r) =>
    csvLine(
      [
        r.month,
        csvText(r.name, dialect),
        csvText(r.slug, dialect),
        csvText(r.plan?.name ?? 'aucune', dialect),
        r.provisional ? 'en cours' : 'clos',
        r.billingMode === 'REGISTERED' ? 'enregistres' : 'actifs',
        n(r.declaredDevices),
        n(r.enabledDevices),
        n(r.activeDevices),
        n(r.billedDevices),
        n(r.messages),
        n(r.smsPlatform),
        n(r.plan?.pricePerDevice ?? 0),
        n(r.charges.fee),
        n(r.charges.smsBilled),
        n(r.plan?.smsPrice ?? 0),
        n(r.charges.devices),
        n(r.charges.sms),
        n(r.charges.total),
      ],
      dialect,
    ),
  );
  return '﻿' + csvLine(HEADER, dialect) + lines.join('');
}
