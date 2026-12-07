export type TenantRole = 'ADMIN' | 'OPERATOR' | 'VIEWER'

export interface Me {
  id: string
  email: string
  name: string
  isSuperAdmin: boolean
  tenants: { id: string; slug: string; name: string; role: TenantRole }[]
}

export interface Tenant {
  id: string
  slug: string
  name: string
}

export type MeasurementValue = number | string | boolean | null

export interface Signal {
  protocol: string
  rssi: number | null
  snr: number | null
  gateways: number | null
  spreadingFactor: number | null
}

export interface Device {
  id: string
  tenantId: string
  name: string
  source: string
  externalId: string
  enabled: boolean
  latitude: number | null
  longitude: number | null
  lastSeenAt: string | null
  createdAt: string
}

export interface DeviceOverview extends Device {
  latest: Record<string, { value: MeasurementValue; time: string }>
  signal: Signal | null
}

export interface LatestValue {
  name: string
  time: string
  value: MeasurementValue
}

export interface SeriesPoint {
  time: string
  avg: number
  min: number
  max: number
  count: number
}

export interface Series {
  name: string
  from: string
  to: string
  bucketSeconds: number
  points: SeriesPoint[]
}

export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL'
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'

export interface AlertRule {
  id: string
  tenantId: string
  deviceId: string | null
  device: { id: string; name: string } | null
  name: string
  kind: 'THRESHOLD' | 'SILENCE'
  severity: AlertSeverity
  measurement: string | null
  operator: 'gt' | 'gte' | 'lt' | 'lte' | null
  threshold: number | null
  silenceMinutes: number | null
  smsTo: string[]
  emailTo: string[]
  enabled: boolean
}

export interface Alert {
  id: string
  status: AlertStatus
  severity: AlertSeverity
  message: string
  value: number | null
  openedAt: string
  acknowledgedAt: string | null
  resolvedAt: string | null
  device: { id: string; name: string }
  rule: { id: string; name: string; kind: AlertRule['kind'] }
  acknowledgedBy: { id: string; name: string } | null
}
