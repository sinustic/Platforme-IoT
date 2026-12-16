export type TenantRole = 'ADMIN' | 'OPERATOR' | 'VIEWER'

export interface Me {
  id: string
  email: string
  name: string
  isSuperAdmin: boolean
  /** Double authentification active sur le compte. */
  mfaEnabled?: boolean
  /** Double authentification exigée (administrateurs, selon la règle de la plateforme). */
  mfaRequired?: boolean
  tenants: { id: string; slug: string; name: string; parentId: string | null; role: TenantRole }[]
}

export interface Tenant {
  id: string
  slug: string
  name: string
  parentId: string | null
  maxDevices: number | null
  maxSubtenants: number | null
  smsMode: 'PLATFORM' | 'OWN'
  smsQuotaMonthly: number | null
}

export interface TenantDetail extends Tenant {
  parent: { id: string; name: string } | null
  _count: { devices: number; memberships: number; subtenants: number }
}

export interface Subtenant extends Tenant {
  _count: { devices: number; memberships: number }
}

export interface Member {
  userId: string
  email: string
  name: string
  role: TenantRole
}

export type SmsConfig =
  | { provider: 'twilio'; accountSid: string; authToken: string | null; from: string }
  | {
      provider: 'http'
      url: string
      headerName?: string
      headerValue?: string | null
      contentType: 'json' | 'form'
      body: string
      from?: string
    }

export interface SmsSettings {
  tenantId: string
  inherited: { id: string; name: string } | null
  mode: 'PLATFORM' | 'OWN'
  config: SmsConfig | null
  quotaMonthly: number | null
  usedThisMonth: number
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
  isPublic: boolean
  /** Objet LoRaWAN créé (ou importé) par SinusIoT dans le serveur réseau. */
  networkManaged: boolean
  networkProfileId: string | null
  joinEui: string | null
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

export type AlertRuleKind = 'THRESHOLD' | 'SILENCE' | 'RATE' | 'STATE'
export type AlertOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'outside'

export interface AlertRule {
  id: string
  tenantId: string
  deviceId: string | null
  device: { id: string; name: string } | null
  name: string
  kind: AlertRuleKind
  severity: AlertSeverity
  measurement: string | null
  operator: AlertOperator | null
  threshold: number | null
  thresholdHigh: number | null
  windowMinutes: number | null
  stateValue: string | null
  durationMinutes: number | null
  hysteresis: number | null
  silenceMinutes: number | null
  smsTo: string[]
  emailTo: string[]
  repeatMinutes: number | null
  maxRepeats: number
  escalateSmsTo: string[]
  lastTestAt: string | null
  lastTestOk: boolean | null
  enabled: boolean
}

export interface AlertRuleTest {
  text: string
  sentAt: string
  ok: boolean
  results: { channel: 'SMS' | 'EMAIL'; to: string; ok: boolean; error: string | null }[]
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
  reminderCount: number
  device: { id: string; name: string }
  rule: { id: string; name: string; kind: AlertRule['kind'] }
  acknowledgedBy: { id: string; name: string } | null
}

export type GatewayState = 'ONLINE' | 'OFFLINE' | 'NEVER_SEEN'

export interface GatewayStats {
  frames: number
  devices: number
  rssi: number | null
  snr: number | null
}

export interface Gateway {
  id: string
  name: string
  description: string | null
  latitude: number | null
  longitude: number | null
  state: GatewayState
  lastSeenAt: string | null
  stateSince: string
  last24h: GatewayStats
}

export interface GatewayIncident {
  id: string
  gatewayId: string
  startedAt: string
  endedAt: string | null
  gateway?: { name: string; state: GatewayState }
}

export interface NetworkOverview {
  supervision: {
    enabled: boolean
    offlineAfterSeconds: number
    lastSyncAt: string | null
    lastError: string | null
  }
  summary: {
    total: number
    online: number
    offline: number
    neverSeen: number
    openIncidents: number
    frames24h: number
  }
  gateways: Gateway[]
}

export interface GatewayDetail extends Gateway {
  incidents: GatewayIncident[]
}

export type NetworkPeriod = '24h' | '7d' | '30d'

export interface GatewayTraffic {
  bucket: 'hour' | 'day'
  source: 'network-server' | 'sinusiot'
  points: { time: string; rx: number; tx: number | null }[]
}

export interface GatewayRadio {
  frames: number
  rssi: { p10: number | null; p50: number | null; p90: number | null }
  snr: { p10: number | null; p50: number | null; p90: number | null }
  spreadingFactors: { spreadingFactor: number | null; frames: number }[]
  devices: {
    deviceId: string
    name: string
    tenantId: string
    tenantName: string
    frames: number
    rssi: number | null
    snr: number | null
  }[]
}

export type WebhookEvent = 'measurement' | 'alert'

export interface Webhook {
  id: string
  tenantId: string
  deviceId: string | null
  device: { id: string; name: string } | null
  name: string
  url: string
  events: WebhookEvent[]
  enabled: boolean
  failureStreak: number
  disabledReason: string | null
  lastSuccessAt: string | null
  lastFailureAt: string | null
  createdAt: string
}

export interface WebhookDelivery {
  id: string
  event: string
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED'
  attempts: number
  nextAttemptAt: string
  lastStatusCode: number | null
  lastError: string | null
  createdAt: string
  deliveredAt: string | null
}

export interface NetworkServer {
  id: string
  name: string
  kind: 'CHIRPSTACK'
  apiUrl: string
  apiTokenHint: string | null
  isDefault: boolean
  lastCheckAt: string | null
  lastError: string | null
  createdAt: string
  _count: { links: number }
}

export interface NetworkLinkState {
  tenantId: string
  isSubtenant: boolean
  linked: boolean
  link: {
    networkServer: { id: string; name: string }
    externalTenantId: string
    externalApplicationId: string
    createdAt: string
    /** Écarts au dernier rapprochement ; null : jamais fait. */
    driftCount: number | null
    reconciledAt: string | null
  } | null
  parentLinked: boolean | null
}

export interface NetworkDeviceProfile {
  id: string
  name: string
  region: string
  macVersion: string
  supportsOtaa: boolean
  supportsClassB: boolean
  supportsClassC: boolean
  tenantId: string | null
}

/** État d'un objet LoRaWAN dans le serveur réseau de son espace. */
export type LorawanStatus =
  | { linked: false }
  | {
      linked: true
      networkServer: { id: string; name: string }
      managed: boolean
      present: boolean
      inSpaceApplication: boolean
      deviceProfileId: string | null
      joinEui: string | null
      disabled: boolean | null
      lastSeenAt: string | null
      activation: { devAddr: string; fCntUp: number } | null
    }

export interface LorawanReconciliation {
  networkServer: string
  inBoth: number
  driftCount: number
  onlyInNetwork: Array<{
    devEui: string
    name: string
    deviceProfileId: string
    deviceProfileName: string | null
    lastSeenAt: string | null
    importable: boolean
  }>
  onlyInPlatform: Array<{ id: string; devEui: string; name: string; managed: boolean }>
}

export interface LorawanImportResult {
  imported: string[]
  skipped: Array<{ devEui: string; reason: string }>
}

/** Position approchée d'un objet LoRaWAN d'après les passerelles qui l'entendent. */
export interface LocationEstimate {
  period: '24h' | '7d'
  estimate: {
    latitude: number
    longitude: number
    radiusM: number
    method: 'single-gateway' | 'weighted-centroid'
    gateways: number
  } | null
  declared: { latitude: number; longitude: number } | null
  distanceFromDeclaredM: number | null
  gateways: Array<{
    id: string
    name: string | null
    latitude: number | null
    longitude: number | null
    rssi: number | null
    snr: number | null
    frames: number
    located: boolean
  }>
}

/** Profil d'objet qui active la mise à jour par radio (TS004 et TS005). */
export interface FuotaProfile {
  id: string
  name: string
  region: string
  supportsClassB: boolean
  supportsClassC: boolean
}

export type FuotaStatus = 'DRAFT' | 'RUNNING' | 'DONE' | 'FAILED' | 'MISSING'

/** Campagne de mise à jour du micrologiciel par radio. */
export interface FuotaCampaign {
  id: string
  tenantId: string
  name: string
  deviceProfileId: string
  firmwareName: string
  firmwareSize: number
  firmwareSha256: string
  multicastClass: 'C' | 'B'
  redundancyPercent: number
  createdById: string | null
  createdAt: string
  startedAt: string | null
  deviceCount: number
}

export interface FuotaDetail extends FuotaCampaign {
  status: FuotaStatus
  completedAt: string | null
  devices: Array<{
    deviceId: string | null
    name: string
    devEui: string
    /** Étapes franchies sur 4. */
    steps: number
    completedAt: string | null
    error: string | null
  }>
  jobs: Array<{
    job: string
    createdAt: string | null
    completedAt: string | null
    attempts: number
    maxRetries: number
    warning: string | null
    error: string | null
  }>
}

/** Indicateurs de qualité de service d'un espace (GET /tenants/:id/quality). */
export type Verdict = 'ok' | 'ko' | 'na'

export interface QualityTargets {
  deliveryRate: number
  alertDelaySeconds: number
  gatewayAvailability: number
  lowSfShare: number
  autonomyDays: number
  continuousDays: number
}

export interface DeviceQuality {
  deviceId: string
  name: string
  source: string
  frames: number
  received: number | null
  expected: number | null
  deliveryRate: number | null
  firstAt: string | null
  lastAt: string | null
  longestGapMinutes: number | null
  continuousDays: number | null
  lowSfShare: number | null
  rssi: number | null
  snr: number | null
  battery: {
    name: string
    unit: '%' | 'V'
    last: number
    slopePerDay: number
    spanDays: number
    /** null : moins d'un jour de mesures, ou batterie stable. */
    autonomyDays: number | null
    /** La batterie ne baisse pas sur la période (solaire, secteur). */
    stable: boolean
  } | null
  verdicts: { delivery: Verdict; lowSf: Verdict; autonomy: Verdict; continuous: Verdict }
}

export interface QualityReport {
  tenant: { id: string; name: string }
  from: string
  to: string
  gapMinutes: number
  targets: QualityTargets
  summary: {
    devices: number
    activeDevices: number
    deliveryRate: number | null
    devicesMeetingDelivery: number
    devicesWithFrameCounter: number
    lowSfShare: number | null
    continuousDaysMin: number | null
    autonomyDaysMin: number | null
    alerts: {
      count: number
      medianSeconds: number | null
      p95Seconds: number | null
      maxSeconds: number | null
      withinTarget: number
    }
    gatewaysMinAvailability: number | null
    verdicts: Record<
      'delivery' | 'lowSf' | 'alertDelay' | 'availability' | 'continuous' | 'autonomy',
      Verdict
    >
  }
  devices: DeviceQuality[]
  alertDelays: Array<{
    alertId: string
    deviceId: string
    deviceName: string
    rule: string
    measuredAt: string
    smsAt: string
    delaySeconds: number
  }>
  gateways: Array<{
    id: string
    name: string
    state: string
    availability: number | null
    outages: number
    downMinutes: number
    verdict: Verdict
  }>
}

/** Ordres aux objets (downlink). */
export type CommandStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'EXPIRED' | 'CANCELLED'

export type ParamType = 'u8' | 'u16' | 'u32' | 'i8' | 'i16' | 'i32'

export interface CommandParam {
  label: string
  unit?: string | null
  type: ParamType
  min: number
  max: number
}

export interface CommandTemplate {
  id: string
  tenantId: string
  name: string
  description: string | null
  fPort: number
  payloadHex: string
  confirmed: boolean
  param: CommandParam | null
  createdAt: string
}

export interface DeviceCommand {
  id: string
  deviceId: string
  templateId: string | null
  label: string
  value: number | null
  transport: 'lorawan' | 'direct'
  fPort: number
  payloadHex: string
  confirmed: boolean
  status: CommandStatus
  error: string | null
  createdById: string | null
  createdByName?: string | null
  viaApiKey: boolean
  createdAt: string
  expiresAt: string
  sentAt: string | null
  deliveredAt: string | null
}
