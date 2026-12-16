import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { SeverityBadge } from '../components/AlertBits'
import { StateBadge } from '../components/DeviceBits'
import { SeriesChart } from '../components/SeriesChart'
import { Wordmark } from '../components/Wordmark'
import { deviceState, STATE_LABEL, type DeviceState } from '../lib/device-state'
import { formatAgo, formatDateTime, formatValue, measurementLabel } from '../lib/format'
import {
  countBy,
  fetchSharedDashboard,
  fetchSharedSeries,
  SharedError,
  type SharedDashboard,
  type SharedDevice,
} from '../lib/shared'
import '../shared.css'

// La carte (Leaflet) n'est chargée que si un objet a une position.
const SharedMap = lazy(() => import('../components/SharedMap'))

const RANGES = [
  { key: '24h', label: '24 h', ms: 86_400_000 },
  { key: '7d', label: '7 jours', ms: 7 * 86_400_000 },
  { key: '30d', label: '30 jours', ms: 30 * 86_400_000 },
] as const

const time = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short' })

/**
 * Tableau de bord ouvert par un lien de partage, sans compte : objets choisis
 * par l'espace, dernières valeurs, courbes et alertes en cours. Lecture seule,
 * actualisé chaque minute.
 */
export default function SharedDashboardPage() {
  const { token = '' } = useParams()
  const dashboard = useQuery({
    queryKey: ['shared', token],
    queryFn: () => fetchSharedDashboard(token),
    refetchInterval: 60_000,
    retry: (count, error) => !(error instanceof SharedError && error.status >= 400) && count < 2,
  })

  useEffect(() => {
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex, nofollow'
    document.head.append(robots)
    return () => robots.remove()
  }, [])
  useEffect(() => {
    document.title = dashboard.data ? `${dashboard.data.title} · SinusIoT` : 'SinusIoT'
  }, [dashboard.data])

  if (dashboard.isPending) {
    return (
      <div className="shared shared-boot" aria-busy="true">
        <Wordmark large />
        <p className="muted">Chargement du tableau de bord…</p>
      </div>
    )
  }
  if (dashboard.isError) {
    return (
      <div className="shared shared-boot">
        <Wordmark large />
        <h1>Tableau de bord indisponible</h1>
        <p className="muted">{dashboard.error.message}</p>
      </div>
    )
  }
  return (
    <Dashboard
      token={token}
      data={dashboard.data}
      stale={dashboard.isRefetchError}
      updatedAt={dashboard.dataUpdatedAt}
    />
  )
}

function Dashboard({
  token,
  data,
  stale,
  updatedAt,
}: {
  token: string
  data: SharedDashboard
  stale: boolean
  updatedAt: number
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const history = useRef<HTMLElement>(null)
  const placed = data.devices.filter((d) => d.latitude !== null && d.longitude !== null)
  const states = countBy(data.devices, (d) => deviceState(d))
  const current = data.devices.find((d) => d.id === selected) ?? firstWithNumbers(data.devices)

  function show(id: string) {
    setSelected(id)
    history.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="shared">
      <header className="shared-band">
        <div className="shared-band-inner">
          <div>
            <p className="shared-producer">{data.producer}</p>
            <h1>{data.title}</h1>
            {data.description && <p className="shared-description">{data.description}</p>}
          </div>
          <p className="shared-readonly">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            Consultation seule
          </p>
        </div>
      </header>

      <main className="shared-main">
        <div className="shared-summary" role="status">
          <dl>
            <div>
              <dt>Objets</dt>
              <dd>{data.devices.length}</dd>
            </div>
            {(['active', 'silent', 'never'] as DeviceState[])
              .filter((s) => states[s] || s === 'active')
              .map((s) => (
                <div key={s} className={`shared-count-${s}`}>
                  <dt>{STATE_LABEL[s]}</dt>
                  <dd>{states[s] ?? 0}</dd>
                </div>
              ))}
            {data.alerts && (
              <div className={data.alerts.length ? 'shared-count-alert' : undefined}>
                <dt>Alertes en cours</dt>
                <dd>{data.alerts.length}</dd>
              </div>
            )}
          </dl>
          <p className="muted small">
            {stale ? (
              <span className="shared-stale">
                Connexion perdue : données de {time.format(updatedAt)}.
              </span>
            ) : (
              <>Mis à jour à {time.format(updatedAt)}, actualisation chaque minute.</>
            )}
          </p>
        </div>

        {data.alerts && (
          <section aria-labelledby="shared-alerts">
            <h2 id="shared-alerts">Alertes en cours</h2>
            {data.alerts.length === 0 ? (
              <p className="panel shared-calm">Aucune alerte en cours.</p>
            ) : (
              <ul className="alerts">
                {data.alerts.map((a) => (
                  <li key={a.id} className={`alert alert-open alert-${a.severity.toLowerCase()}`}>
                    <SeverityBadge severity={a.severity} />
                    <div className="alert-body">
                      <p className="alert-title">
                        <button type="button" className="link" onClick={() => show(a.deviceId)}>
                          {a.deviceName}
                        </button>
                      </p>
                      <p className="alert-message">{a.message}</p>
                    </div>
                    <p className="alert-status" title={formatDateTime(a.openedAt)}>
                      depuis {formatAgo(a.openedAt).replace(/^il y a /, '')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {placed.length > 0 && (
          <section aria-labelledby="shared-map">
            <div className="history-head">
              <h2 id="shared-map">Carte</h2>
              <ul className="legend" aria-label="Légende">
                {(['active', 'silent', 'never'] as const).map((s) => (
                  <li key={s}>
                    <span className={`legend-dot legend-${s}`} aria-hidden="true" />
                    {STATE_LABEL[s]}
                  </li>
                ))}
              </ul>
            </div>
            <Suspense fallback={<div className="map shared-map" aria-busy="true" />}>
              <SharedMap devices={placed} selected={current?.id ?? null} onSelect={show} />
            </Suspense>
          </section>
        )}

        <section aria-labelledby="shared-devices">
          <h2 id="shared-devices">Dernières valeurs</h2>
          {data.devices.length === 0 ? (
            <p className="panel">Aucun objet n’est partagé pour l’instant.</p>
          ) : (
            <ul className="shared-cards">
              {data.devices.map((d) => (
                <DeviceCard
                  key={d.id}
                  device={d}
                  current={d.id === current?.id}
                  onShow={() => show(d.id)}
                />
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="shared-history" ref={history} className="history">
          {current ? (
            <History
              key={current.id}
              token={token}
              devices={data.devices}
              device={current}
              onDevice={setSelected}
            />
          ) : (
            <>
              <h2 id="shared-history">Historique</h2>
              <p className="muted chart-empty">Aucune mesure chiffrée à tracer pour l’instant.</p>
            </>
          )}
        </section>
      </main>

      <footer className="shared-foot">
        <p>
          Données publiées par <strong>{data.producer}</strong>
          {data.expiresAt && <>, consultables jusqu’au {formatDateTime(data.expiresAt)}</>}.
        </p>
        <p className="muted">
          Propulsé par <Wordmark />
        </p>
      </footer>
    </div>
  )
}

function numericNames(d: SharedDevice) {
  return Object.entries(d.latest)
    .filter(([, v]) => typeof v.value === 'number')
    .map(([n]) => n)
    .sort()
}

function firstWithNumbers(devices: SharedDevice[]) {
  return devices.find((d) => numericNames(d).length) ?? null
}

function DeviceCard({
  device: d,
  current,
  onShow,
}: {
  device: SharedDevice
  current: boolean
  onShow: () => void
}) {
  const values = Object.entries(d.latest).sort(([a], [b]) => a.localeCompare(b))
  const canPlot = values.some(([, v]) => typeof v.value === 'number')
  return (
    <li className={current ? 'shared-card shared-card-current' : 'shared-card'}>
      <div className="shared-card-head">
        <h3>{d.name}</h3>
        <StateBadge state={deviceState(d)} />
      </div>
      <p className="muted small">
        {d.lastSeenAt ? `Dernier message ${formatAgo(d.lastSeenAt)}` : 'Aucun message reçu'}
      </p>
      {values.length > 0 ? (
        <dl className="shared-values">
          {values.map(([name, v]) => (
            <div key={name}>
              <dt>{measurementLabel(name)}</dt>
              <dd title={formatDateTime(v.time)}>{formatValue(v.value)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted small">Aucune valeur sur les 30 derniers jours.</p>
      )}
      {canPlot && (
        <button type="button" className="link small" onClick={onShow} aria-pressed={current}>
          {current ? 'Courbe affichée ci-dessous' : 'Voir la courbe'}
        </button>
      )}
    </li>
  )
}

function History({
  token,
  devices,
  device,
  onDevice,
}: {
  token: string
  devices: SharedDevice[]
  device: SharedDevice
  onDevice: (id: string) => void
}) {
  const names = numericNames(device)
  const plottable = useMemo(() => devices.filter((d) => numericNames(d).length), [devices])
  const [name, setName] = useState(names[0] ?? '')
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('24h')
  const ms = RANGES.find((r) => r.key === range)!.ms
  const series = useQuery({
    queryKey: ['shared', token, 'series', device.id, name, range],
    queryFn: () => fetchSharedSeries(token, device.id, name, new Date(Date.now() - ms)),
    enabled: !!name,
    refetchInterval: 60_000,
  })

  return (
    <>
      <div className="history-head">
        <h2 id="shared-history">Historique</h2>
        <div className="toolbar">
          {plottable.length > 1 && (
            <label>
              <span className="visually-hidden">Objet</span>
              <select value={device.id} onChange={(e) => onDevice(e.target.value)}>
                {plottable.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {names.length > 1 && (
            <label>
              <span className="visually-hidden">Mesure</span>
              <select value={name} onChange={(e) => setName(e.target.value)}>
                {names.map((n) => (
                  <option key={n} value={n}>
                    {measurementLabel(n)}
                  </option>
                ))}
              </select>
            </label>
          )}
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
      <p className="muted small shared-history-label">
        {device.name}, {measurementLabel(name)}
      </p>
      {series.data && series.data.points.length > 0 ? (
        <SeriesChart
          points={series.data.points}
          from={new Date(series.data.from)}
          to={new Date(series.data.to)}
          label={`${measurementLabel(name)}, ${device.name}`}
        />
      ) : (
        <p className="muted chart-empty" aria-busy={series.isPending}>
          {series.isPending
            ? 'Chargement…'
            : series.isError
              ? series.error.message
              : 'Aucune mesure sur cette période.'}
        </p>
      )}
    </>
  )
}
