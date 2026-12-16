import { csvLine, csvText, type CsvDialect } from '../measurements/csv.js';
import type { UsageReport } from './usage.service.js';

const HEADER = [
  'mois',
  'espace',
  'identifiant',
  'offre',
  'statut',
  'objets_enregistres',
  'objets_actifs',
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
        n(r.declaredDevices),
        n(r.activeDevices),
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
