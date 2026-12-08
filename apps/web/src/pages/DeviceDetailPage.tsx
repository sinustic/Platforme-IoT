import { useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { StateBadge } from '../components/DeviceBits'
import { ExportCsv } from '../components/ExportCsv'
import { SeriesChart } from '../components/SeriesChart'
import { AlertList } from './AlertsPage'
import { api } from '../lib/api'
import { deviceState } from '../lib/device-state'
import {
  formatAgo,
  formatDateTime,
  formatNumber,
  formatValue,
  measurementLabel,
} from '../lib/format'
import { canAct, useSession } from '../lib/session'
import type { Alert, Device, LatestValue, Series } from '../lib/types'

const RANGES = [
  { key: '24h', label: '24 heures', ms: 86400_000 },
  { key: '7j', label: '7 jours', ms: 7 * 86400_000 },
  { key: '30j', label: '30 jours', ms: 30 * 86400_000 },
] as const

const SOURCE_LABEL: Record<string, string> = { chirpstack: 'LoRaWAN', direct: 'Envoi direct' }

export function DeviceDetailPage() {
  const { id } = useParams()
  const { role } = useSession()
  const device = useQuery({
    queryKey: ['device', id],
    queryFn: () => api<Device>(`/devices/${id}`),
  })
  const latest = useQuery({
    queryKey: ['latest', id],
    queryFn: () => api<LatestValue[]>(`/devices/${id}/measurements/latest`),
    refetchInterval: 30_000,
  })

  const numeric = useMemo(
    () =>
      (latest.data ?? [])
        .filter((m) => typeof m.value === 'number')
        .map((m) => m.name)
        // Les mesures de service (batterie) passent après les mesures métier.
        .sort((a, b) => Number(/^batt/i.test(a)) - Number(/^batt/i.test(b))),
    [latest.data],
  )
  const [chosen, setChosen] = useState<string | null>(null)
  const measure = chosen && numeric.includes(chosen) ? chosen : (numeric[0] ?? null)

  if (device.isError) {
    return (
      <div className="page">
        <p className="form-error">{device.error.message}</p>
        <Link to="/objets">Retour aux objets</Link>
      </div>
    )
  }
  if (!device.data) return <div className="page" aria-busy="true" />
  const d = device.data

  return (
    <div className="page">
      <nav className="crumbs">
        <Link to="/objets">Objets</Link>
      </nav>
      <header className="page-head device-head">
        <div>
          <h1>{d.name}</h1>
          <p className="muted">
            {SOURCE_LABEL[d.source] ?? d.source} <span className="ident">{d.externalId}</span>
          </p>
        </div>
        <div className="device-status">
          <StateBadge state={deviceState(d)} />
          <span className="muted">
            {d.lastSeenAt ? `Dernier message ${formatAgo(d.lastSeenAt)}` : 'Aucun message reçu'}
          </span>
        </div>
      </header>

      <DeviceAlerts tenantId={d.tenantId} deviceId={d.id} />

      <section aria-labelledby="latest-title">
        <h2 id="latest-title">Dernières valeurs</h2>
        {latest.data?.length ? (
          <dl className="latest">
            {latest.data.map((m) => (
              <div key={m.name}>
                <dt>{measurementLabel(m.name)}</dt>
                <dd>{formatValue(m.value)}</dd>
                <dd className="muted small" title={formatDateTime(m.time)}>
                  {formatAgo(m.time)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="muted">Pas encore de mesure pour cet objet.</p>
        )}
      </section>

      {measure && (
        <MeasureHistory deviceId={d.id} names={numeric} name={measure} onName={setChosen} />
      )}

      <section aria-labelledby="export-title">
        <h2 id="export-title">Exporter les mesures</h2>
        <ExportCsv path={`/devices/${d.id}/measurements/export.csv`} label="Télécharger le CSV" />
      </section>

      {canAct(role, 'ADMIN') && <OpenDataSwitch device={d} />}

      {canAct(role, 'OPERATOR') && <PositionForm device={d} />}
    </div>
  )
}

function MeasureHistory({
  deviceId,
  names,
  name,
  onName,
}: {
  deviceId: string
  names: string[]
  name: string
  onName: (n: string) => void
}) {
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('24h')
  const [showTable, setShowTable] = useState(false)
  const ms = RANGES.find((r) => r.key === range)!.ms
  const series = useQuery({
    queryKey: ['series', deviceId, name, range],
    queryFn: () => {
      const to = new Date()
      const from = new Date(to.getTime() - ms)
      const q = new URLSearchParams({ name, from: from.toISOString(), to: to.toISOString() })
      return api<Series>(`/devices/${deviceId}/measurements/series?${q}`)
    },
    refetchInterval: 60_000,
  })

  return (
    <section aria-labelledby="history-title" className="history">
      <div className="history-head">
        <h2 id="history-title">Historique</h2>
        <div className="toolbar">
          <label className="select">
            <span className="visually-hidden">Mesure</span>
            <select value={name} onChange={(e) => onName(e.target.value)}>
              {names.map((n) => (
                <option key={n} value={n}>
                  {measurementLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <div className="segmented" role="group" aria-label="Période">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                aria-pressed={range === r.key}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {series.data && series.data.points.length > 0 ? (
        <>
          <SeriesChart
            points={series.data.points}
            from={new Date(series.data.from)}
            to={new Date(series.data.to)}
            label={measurementLabel(name)}
          />
          <p className="muted small">
            Moyenne par tranche de {bucketLabel(series.data.bucketSeconds)}, avec l’écart entre
            minimum et maximum.{' '}
            <button type="button" className="link" onClick={() => setShowTable((v) => !v)}>
              {showTable ? 'Masquer les valeurs' : 'Voir les valeurs'}
            </button>
          </p>
          {showTable && (
            <div className="table-wrap">
              <table className="values">
                <thead>
                  <tr>
                    <th scope="col">Début de tranche</th>
                    <th scope="col">Moyenne</th>
                    <th scope="col">Min.</th>
                    <th scope="col">Max.</th>
                    <th scope="col">Mesures</th>
                  </tr>
                </thead>
                <tbody>
                  {[...series.data.points].reverse().map((p) => (
                    <tr key={p.time}>
                      <td>{formatDateTime(p.time)}</td>
                      <td>{formatNumber(p.avg)}</td>
                      <td>{formatNumber(p.min)}</td>
                      <td>{formatNumber(p.max)}</td>
                      <td>{p.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <p className="muted chart-empty" aria-busy={series.isPending}>
          {series.isPending ? 'Chargement…' : 'Aucune mesure sur cette période.'}
        </p>
      )}
    </section>
  )
}

function bucketLabel(s: number): string {
  if (s < 3600) return `${Math.round(s / 60)} min`
  if (s < 86400) return `${formatNumber(s / 3600, 1)} h`
  return `${formatNumber(s / 86400, 1)} j`
}

function PositionForm({ device }: { device: Device }) {
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (body: { latitude: number | null; longitude: number | null }) =>
      api<Device>(`/devices/${device.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (d) => {
      client.setQueryData(['device', device.id], d)
      void client.invalidateQueries({ queryKey: ['overview', d.tenantId] })
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const num = (k: string) => {
      const v = String(f.get(k)).trim().replace(',', '.')
      return v === '' ? null : Number(v)
    }
    save.mutate({ latitude: num('latitude'), longitude: num('longitude') })
  }

  return (
    <section aria-labelledby="position-title">
      <h2 id="position-title">Position</h2>
      <form className="panel position" onSubmit={submit}>
        <label>
          Latitude
          <input
            name="latitude"
            inputMode="decimal"
            defaultValue={device.latitude ?? ''}
            placeholder="6,3654"
          />
        </label>
        <label>
          Longitude
          <input
            name="longitude"
            inputMode="decimal"
            defaultValue={device.longitude ?? ''}
            placeholder="2,4183"
          />
        </label>
        <button className="button button-quiet" type="submit" disabled={save.isPending}>
          Enregistrer la position
        </button>
        {save.isSuccess && (
          <p className="small" role="status">
            Position enregistrée.
          </p>
        )}
        {save.isError && (
          <p className="form-error" role="alert">
            {save.error.message}
          </p>
        )}
      </form>
    </section>
  )
}

/** Alertes en cours sur l'objet ; rien n'est affiché s'il n'y en a pas. */
function DeviceAlerts({ tenantId, deviceId }: { tenantId: string; deviceId: string }) {
  const query = useQuery({
    queryKey: ['alerts', tenantId, 'device', deviceId],
    queryFn: () => api<Alert[]>(`/tenants/${tenantId}/alerts?status=active&deviceId=${deviceId}`),
    refetchInterval: 30_000,
  })
  if (!query.data?.length) return null
  return (
    <section aria-labelledby="device-alerts-title">
      <h2 id="device-alerts-title">Alertes en cours</h2>
      <AlertList query={query} empty="" />
    </section>
  )
}

/** Données ouvertes : publier les mesures de l'objet sans authentification. */
function OpenDataSwitch({ device }: { device: Device }) {
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (isPublic: boolean) =>
      api<Device>(`/devices/${device.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic }),
      }),
    onSuccess: (d) => client.setQueryData(['device', device.id], d),
  })
  const link = `${location.origin}/api/v1/open/devices/${device.id}`
  return (
    <section aria-labelledby="open-title">
      <h2 id="open-title">Données ouvertes</h2>
      <div className="panel open-data">
        <label className="switch">
          <input
            type="checkbox"
            checked={device.isPublic}
            disabled={save.isPending}
            onChange={(e) => save.mutate(e.target.checked)}
          />
          Publier les mesures de cet objet
        </label>
        <p className="muted small">
          Le nom, la position et les mesures deviennent lisibles par tous, sans compte, sous licence
          libre. L’identifiant technique et les autres objets restent privés.
        </p>
        {device.isPublic && (
          <p className="small">
            Adresse publique : <a href={link}>{link}</a>
          </p>
        )}
        {save.isError && (
          <p className="form-error" role="alert">
            {save.error.message}
          </p>
        )}
      </div>
    </section>
  )
}
