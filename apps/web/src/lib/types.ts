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
