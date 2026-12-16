// Tableaux de bord partagés : types, et lecture publique par le lien (sans compte).
import type { AlertSeverity, AlertStatus, MeasurementValue, Series } from './types'

/** Partage vu par les membres de l'espace (Intégrations). */
export interface DashboardShare {
  id: string
  tenantId: string
  title: string
  description: string | null
  token: string
  deviceIds: string[]
  /** Vide : toutes les grandeurs. */
  measurements: string[]
  showAlerts: boolean
  expiresAt: string | null
  viewCount: number
  lastViewedAt: string | null
  createdAt: string
  updatedAt: string
  createdBy: { id: string; name: string } | null
}

export interface SharedDevice {
  id: string
  name: string
  enabled: boolean
  latitude: number | null
  longitude: number | null
  lastSeenAt: string | null
  latest: Record<string, { value: MeasurementValue; time: string }>
}

export interface SharedAlert {
  id: string
  deviceId: string
  deviceName: string
  severity: AlertSeverity
  status: AlertStatus
  message: string
  value: number | null
  openedAt: string
}

/** Contenu du tableau ouvert par le lien. */
export interface SharedDashboard {
  title: string
  description: string | null
  producer: string
  expiresAt: string | null
  generatedAt: string
  measurements: string[]
  showAlerts: boolean
  devices: SharedDevice[]
  /** null : alertes non partagées. */
  alerts: SharedAlert[] | null
}

/** Adresse publique du tableau. */
export function shareUrl(token: string, origin = window.location.origin): string {
  return `${origin}/partage/${token}`
}

export class SharedError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Lecture publique : jamais de jeton de session, même si l'on est connecté. */
async function sharedGet<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1/shared/${path}`, { credentials: 'omit' })
  } catch {
    throw new SharedError(0, 'Serveur injoignable. Vérifiez votre connexion.')
  }
  if (!res.ok) {
    const message =
      res.status === 410
        ? 'Ce lien de partage a expiré. Demandez un nouveau lien à l’organisation qui vous l’a transmis.'
        : res.status === 404
          ? 'Ce tableau de bord n’existe pas ou n’est plus partagé. Vérifiez le lien reçu.'
          : `Le tableau de bord est momentanément indisponible (erreur ${res.status}).`
    throw new SharedError(res.status, message)
  }
  return res.json() as Promise<T>
}

export function fetchSharedDashboard(token: string) {
  return sharedGet<SharedDashboard>(encodeURIComponent(token))
}

export function fetchSharedSeries(token: string, deviceId: string, name: string, from: Date) {
  const q = new URLSearchParams({ name, from: from.toISOString(), to: new Date().toISOString() })
  return sharedGet<Series>(`${encodeURIComponent(token)}/devices/${deviceId}/series?${q}`)
}

/** Objets actifs, muets… pour le résumé. */
export function countBy<T>(items: T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) out[key(i)] = (out[key(i)] ?? 0) + 1
  return out
}
