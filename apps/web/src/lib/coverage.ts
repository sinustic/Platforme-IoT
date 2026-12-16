import { formatNumber } from './format'

export type CoverageMetric = 'rssi' | 'snr'

export const COVERAGE_PERIODS = [
  { key: '24h', label: '24 h' },
  { key: '7d', label: '7 jours' },
  { key: '30d', label: '30 jours' },
  { key: '90d', label: '90 jours' },
] as const
export type CoveragePeriod = (typeof COVERAGE_PERIODS)[number]['key']

export const CELL_SIZES = [50, 100, 250, 500, 1000] as const
export type CellSize = (typeof CELL_SIZES)[number]

/**
 * Classes de réception, de la meilleure à la plus faible. Une seule teinte
 * (bleu), du plus foncé au plus clair : plus c'est foncé, mieux c'est reçu.
 * Seuils usuels en LoRaWAN : la démodulation tient jusqu'à environ -7,5 dB de
 * SNR en SF7 et -20 dB en SF12 ; un RSSI sous -120 dBm est en limite.
 */
export interface CoverageLevel {
  label: string
  /** Borne basse incluse (dBm ou dB) ; null pour la dernière classe. */
  min: number | null
  color: string
}

export const LEVELS: Record<CoverageMetric, CoverageLevel[]> = {
  rssi: [
    { label: '≥ -90 dBm', min: -90, color: '#0e3d7e' },
    { label: '-90 à -100', min: -100, color: '#1b64be' },
    { label: '-100 à -110', min: -110, color: '#257de0' },
    { label: '-110 à -120', min: -120, color: '#519ced' },
    { label: '< -120 dBm', min: null, color: '#84b9f3' },
  ],
  snr: [
    { label: '≥ 5 dB', min: 5, color: '#0e3d7e' },
    { label: '0 à 5', min: 0, color: '#1b64be' },
    { label: '-5 à 0', min: -5, color: '#257de0' },
    { label: '-10 à -5', min: -10, color: '#519ced' },
    { label: '< -10 dB', min: null, color: '#84b9f3' },
  ],
}

/** Valeur d'une maille pour la métrique : médiane de la meilleure réception de chaque trame. */
export function cellValue(cell: CoverageCell, metric: CoverageMetric): number | null {
  return cell[metric].median
}

export function levelOf(value: number | null, metric: CoverageMetric): CoverageLevel | null {
  if (value === null) return null
  const levels = LEVELS[metric]
  return levels.find((l) => l.min === null || value >= l.min) ?? levels[levels.length - 1]
}

/** Nombre de mailles par classe, pour la légende et le tableau. */
export function levelCounts(cells: CoverageCell[], metric: CoverageMetric): number[] {
  const counts = LEVELS[metric].map(() => 0)
  for (const c of cells) {
    const level = levelOf(cellValue(c, metric), metric)
    if (level) counts[LEVELS[metric].indexOf(level)]++
  }
  return counts
}

export const formatDb = (v: number | null, unit: 'dBm' | 'dB') =>
  v === null ? '—' : `${formatNumber(v, 1)} ${unit}`

/** Maille de la carte (réponse de l'API). */
export interface CoverageCell {
  row: number
  col: number
  bounds: { south: number; west: number; north: number; east: number }
  center: { latitude: number; longitude: number }
  samples: number
  gateways: number
  bestGateway: string | null
  rssi: { best: number | null; median: number | null }
  snr: { best: number | null; median: number | null }
  lastAt: string
}

export interface CoverageMap {
  period: CoveragePeriod
  cellSizeM: CellSize
  from: string
  to: string
  summary: {
    samples: number
    cells: number
    areaKm2: number
    mappers: number
    gateways: number
    truncated: boolean
  }
  mappers: {
    deviceId: string
    name: string
    tenantId: string
    tenantName: string
    samples: number
    lastAt: string
  }[]
  gateways: {
    id: string
    name: string | null
    latitude: number | null
    longitude: number | null
    samples: number
    rssi: number | null
    snr: number | null
  }[]
  cells: CoverageCell[]
}
