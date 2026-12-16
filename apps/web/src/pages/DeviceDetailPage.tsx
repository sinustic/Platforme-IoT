import { lazy, Suspense, useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { StateBadge } from '../components/DeviceBits'
import { CommandsPanel } from '../components/CommandsPanel'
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
import { randomAppKey, useDeviceProfiles } from '../lib/queries'
import type {
  Alert,
  Device,
  LatestValue,
  LocationEstimate,
  LorawanStatus,
  Series,
} from '../lib/types'

const EstimateMap = lazy(() => import('../components/EstimateMap'))

const RANGES = [
  { key: '24h', label: '24 heures', ms: 86400_000 },
  { key: '7j', label: '7 jours', ms: 7 * 86400_000 },
  { key: '30j', label: '30 jours', ms: 30 * 86400_000 },
] as const

const SOURCE_LABEL: Record<string, string> = {
  chirpstack: 'LoRaWAN',
  lns: 'LoRaWAN, autre serveur réseau',
  direct: 'Envoi direct',
}

export function DeviceDetailPage() {
  const { id } = useParams()
  const { role, me } = useSession()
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

      {(d.source === 'chirpstack' || d.source === 'direct') && (
        <CommandsPanel
          device={d}
          canSend={canAct(role, 'OPERATOR')}
          canSendFree={me.isSuperAdmin || canAct(role, 'ADMIN')}
          canManageTemplates={me.isSuperAdmin || canAct(role, 'ADMIN')}
        />
      )}

      {d.source === 'chirpstack' && <LorawanPanel device={d} canEdit={canAct(role, 'OPERATOR')} />}

      {canAct(role, 'ADMIN') && <OpenDataSwitch device={d} />}

      {d.source !== 'direct' && <NetworkLocation device={d} canEdit={canAct(role, 'OPERATOR')} />}

      {canAct(role, 'OPERATOR') && <PositionForm key={`${d.latitude},${d.longitude}`} device={d} />}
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

/** État de l'objet dans le serveur réseau, profil et clé OTAA. */
function LorawanPanel({ device, canEdit }: { device: Device; canEdit: boolean }) {
  const client = useQueryClient()
  const status = useQuery({
    queryKey: ['device', device.id, 'lorawan'],
    queryFn: () => api<LorawanStatus>(`/devices/${device.id}/lorawan`),
    refetchInterval: 60_000,
  })
  const linked = status.data?.linked === true
  const profiles = useDeviceProfiles(device.tenantId, linked && device.networkManaged && canEdit)
  const [appKey, setAppKey] = useState('')
  const [savedKey, setSavedKey] = useState<string | null>(null)

  const setKey = useMutation({
    mutationFn: (key: string) =>
      api(`/devices/${device.id}/lorawan/key`, {
        method: 'PUT',
        body: JSON.stringify({ appKey: key }),
      }),
    onSuccess: (_r, key) => {
      setSavedKey(key)
      setAppKey('')
    },
  })
  const setProfile = useMutation({
    mutationFn: (deviceProfileId: string) =>
      api<Device>(`/devices/${device.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ lorawan: { deviceProfileId } }),
      }),
    onSuccess: (d) => {
      client.setQueryData(['device', device.id], d)
      void client.invalidateQueries({ queryKey: ['device', device.id, 'lorawan'] })
    },
  })

  let body
  if (status.isPending) body = <p className="muted small">Interrogation du serveur réseau…</p>
  else if (status.isError) body = <p className="form-error small">{status.error.message}</p>
  else if (!status.data.linked)
    body = (
      <p className="muted">
        L’espace n’est pas raccordé au réseau LoRaWAN : SinusIoT reçoit les messages de l’objet sans
        le gérer dans le serveur réseau.
      </p>
    )
  else {
    const st = status.data
    const profileName =
      profiles.data?.find((p) => p.id === st.deviceProfileId)?.name ?? st.deviceProfileId ?? '—'
    body = (
      <>
        {!st.present ? (
          <p className="form-error small" role="status">
            Absent du serveur {st.networkServer.name} : ses messages ne parviennent pas à SinusIoT.
          </p>
        ) : !st.inSpaceApplication ? (
          <p className="form-error small" role="status">
            Présent dans {st.networkServer.name}, mais hors de l’application de l’espace.
          </p>
        ) : null}
        <dl className="lorawan-facts">
          <div>
            <dt>Serveur réseau</dt>
            <dd>{st.networkServer.name}</dd>
          </div>
          <div>
            <dt>Gestion</dt>
            <dd>{st.managed ? 'Par SinusIoT' : 'Dans le serveur réseau'}</dd>
          </div>
          {st.present && (
            <>
              <div>
                <dt>Profil</dt>
                <dd>{profileName}</dd>
              </div>
              <div>
                <dt>JoinEUI</dt>
                <dd className="ident">{st.joinEui ?? '0000000000000000'}</dd>
              </div>
              <div>
                <dt>Session</dt>
                <dd>
                  {st.activation ? (
                    <>
                      DevAddr <span className="ident">{st.activation.devAddr}</span>, trame{' '}
                      {formatNumber(st.activation.fCntUp)}
                    </>
                  ) : (
                    'Pas encore joint'
                  )}
                </dd>
              </div>
              <div>
                <dt>Vu par le réseau</dt>
                <dd>{st.lastSeenAt ? formatAgo(st.lastSeenAt) : 'jamais'}</dd>
              </div>
            </>
          )}
        </dl>
        {canEdit && st.managed && st.present && (
          <>
            {profiles.data && profiles.data.length > 1 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  setProfile.mutate(String(new FormData(e.currentTarget).get('profile')))
                }}
              >
                <label>
                  Profil d’objet
                  <select name="profile" defaultValue={st.deviceProfileId ?? undefined}>
                    {profiles.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  className="button button-quiet"
                  disabled={setProfile.isPending}
                >
                  Changer de profil
                </button>
                {setProfile.isError && (
                  <p className="form-error" role="alert">
                    {setProfile.error.message}
                  </p>
                )}
              </form>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                setKey.mutate(appKey)
              }}
            >
              <label className="key-field">
                Nouvelle AppKey
                <span className="key-input">
                  <input
                    required
                    value={appKey}
                    onChange={(e) => setAppKey(e.target.value.trim())}
                    pattern="[0-9A-Fa-f]{32}"
                    placeholder="32 caractères hexadécimaux"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => setAppKey(randomAppKey())}
                  >
                    Générer
                  </button>
                </span>
              </label>
              <button type="submit" className="button button-quiet" disabled={setKey.isPending}>
                Remplacer la clé
              </button>
              {savedKey && (
                <p className="small" role="status">
                  Clé remplacée dans le serveur réseau : <span className="ident">{savedKey}</span>.
                  Programmez-la dans l’objet ; il devra rejoindre le réseau à nouveau.
                </p>
              )}
              {setKey.isError && (
                <p className="form-error" role="alert">
                  {setKey.error.message}
                </p>
              )}
            </form>
          </>
        )}
      </>
    )
  }

  return (
    <section aria-labelledby="lorawan-device-title">
      <h2 id="lorawan-device-title">Réseau LoRaWAN</h2>
      <div className="panel lorawan-panel">{body}</div>
    </section>
  )
}

const distanceText = (m: number) =>
  m < 1000 ? `${Math.round(m / 10) * 10} m` : `${formatNumber(m / 1000, 1)} km`

/** Position approchée d'après les passerelles qui reçoivent l'objet. */
function NetworkLocation({ device, canEdit }: { device: Device; canEdit: boolean }) {
  const client = useQueryClient()
  const [period, setPeriod] = useState<'24h' | '7d'>('24h')
  const query = useQuery({
    queryKey: ['device', device.id, 'location', period, device.latitude, device.longitude],
    queryFn: () =>
      api<LocationEstimate>(`/devices/${device.id}/location/estimate?period=${period}`),
  })
  const apply = useMutation({
    mutationFn: (pos: { latitude: number; longitude: number }) =>
      api<Device>(`/devices/${device.id}`, { method: 'PATCH', body: JSON.stringify(pos) }),
    onSuccess: (d) => {
      client.setQueryData(['device', device.id], d)
      void client.invalidateQueries({ queryKey: ['overview', d.tenantId] })
    },
  })
  const data = query.data
  const e = data?.estimate

  return (
    <section aria-labelledby="estimate-title">
      <div className="history-head">
        <h2 id="estimate-title">Position estimée par le réseau</h2>
        <div className="segmented" role="group" aria-label="Période">
          {(['24h', '7d'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p === '24h' ? '24 heures' : '7 jours'}
            </button>
          ))}
        </div>
      </div>
      <div className="panel estimate">
        {query.isPending ? (
          <p className="muted small">Calcul…</p>
        ) : query.isError ? (
          <p className="form-error small">{query.error.message}</p>
        ) : !e ? (
          <p className="muted">
            {data!.gateways.length === 0
              ? 'Aucune trame reçue sur la période : pas d’estimation possible.'
              : 'Les passerelles qui ont reçu l’objet n’ont pas de position connue.'}
          </p>
        ) : (
          <>
            <p>
              {e.method === 'single-gateway'
                ? `Une seule passerelle reçoit l’objet : il se trouve dans un rayon d’environ ${distanceText(e.radiusM)} autour d’elle.`
                : `D’après ${e.gateways} passerelles, l’objet se trouve dans un rayon d’environ ${distanceText(e.radiusM)} autour du point estimé.`}
              {data!.distanceFromDeclaredM !== null &&
                ` Sa position déclarée est à ${distanceText(data!.distanceFromDeclaredM)} de l’estimation.`}
            </p>
            <Suspense fallback={<div className="map map-small" aria-busy="true" />}>
              <EstimateMap data={data!} />
            </Suspense>
            <ul className="map-legend small" aria-label="Légende">
              <li>
                <span className="key key-zone" aria-hidden="true" /> Zone probable
              </li>
              <li>
                <span className="key key-gateway" aria-hidden="true" /> Passerelle qui reçoit
                l’objet
              </li>
              {data!.declared && (
                <li>
                  <span className="key key-declared" aria-hidden="true" /> Position déclarée
                </li>
              )}
            </ul>
            <p className="muted small">
              Estimation tirée de la force du signal reçu par chaque passerelle : utile pour
              retrouver un objet ou vérifier sa position, pas pour le suivre.
            </p>
            {canEdit && (
              <div className="form-actions">
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={apply.isPending}
                  onClick={() => apply.mutate({ latitude: e.latitude, longitude: e.longitude })}
                >
                  Utiliser comme position de l’objet
                </button>
                {apply.isSuccess && (
                  <span className="small" role="status">
                    Position enregistrée.
                  </span>
                )}
                {apply.isError && (
                  <span className="form-error small" role="alert">
                    {apply.error.message}
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
