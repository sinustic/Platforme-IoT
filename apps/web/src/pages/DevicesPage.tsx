import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FreshnessBar, SignalMeter, StateBadge } from '../components/DeviceBits'
import { api } from '../lib/api'
import {
  batteryOf,
  deviceState,
  freshness,
  signalQuality,
  STATE_LABEL,
  type DeviceState,
} from '../lib/device-state'
import { formatAgo, formatValue, measurementLabel } from '../lib/format'
import { canAct, useSession } from '../lib/session'
import { useOverview } from '../lib/queries'

const FILTERS: Array<DeviceState | 'all'> = ['all', 'active', 'silent', 'never', 'disabled']
const HIDDEN_IN_SUMMARY = /^batt/i

export function DevicesPage() {
  const { tenant, role } = useSession()
  const overview = useOverview(tenant!.id)
  const [filter, setFilter] = useState<DeviceState | 'all'>('all')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)

  const now = overview.dataUpdatedAt
  const rows = useMemo(() => {
    return (overview.data ?? []).map((d) => ({
      device: d,
      state: deviceState(d, now),
      fresh: freshness(d, now),
    }))
  }, [overview.data, now])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length }
    for (const r of rows) c[r.state] = (c[r.state] ?? 0) + 1
    return c
  }, [rows])

  const needle = search.trim().toLowerCase()
  const visible = rows.filter(
    (r) =>
      (filter === 'all' || r.state === filter) &&
      (!needle ||
        r.device.name.toLowerCase().includes(needle) ||
        r.device.externalId.toLowerCase().includes(needle)),
  )

  return (
    <div className="page">
      <header className="page-head">
        <h1>Objets</h1>
        {canAct(role, 'OPERATOR') && (
          <button className="button" type="button" onClick={() => setAdding((v) => !v)}>
            {adding ? 'Fermer' : 'Ajouter un objet'}
          </button>
        )}
      </header>

      {adding && <AddDeviceForm tenantId={tenant!.id} onDone={() => setAdding(false)} />}

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Filtrer par état">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              disabled={f !== 'all' && !counts[f]}
            >
              {f === 'all' ? 'Tous' : STATE_LABEL[f]}{' '}
              <span className="count">{counts[f] ?? 0}</span>
            </button>
          ))}
        </div>
        <input
          className="search"
          type="search"
          placeholder="Nom ou identifiant"
          aria-label="Rechercher un objet"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {overview.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement des objets…
        </p>
      ) : overview.isError ? (
        <p className="form-error">Liste indisponible : {overview.error.message}</p>
      ) : rows.length === 0 ? (
        <div className="empty">
          <h2>Aucun objet dans cet espace</h2>
          <p className="muted">
            Ajoutez un objet avec son identifiant (DevEUI pour un objet LoRaWAN) : ses mesures
            apparaîtront ici dès son premier message.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="devices">
            <thead>
              <tr>
                <th scope="col">Objet</th>
                <th scope="col">État</th>
                <th scope="col">Dernier message</th>
                <th scope="col">Batterie</th>
                <th scope="col">Signal</th>
                <th scope="col">Dernières valeurs</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ device: d, state, fresh }) => {
                const battery = batteryOf(d.latest)
                const values = Object.entries(d.latest)
                  .filter(([name]) => !HIDDEN_IN_SUMMARY.test(name))
                  .slice(0, 3)
                return (
                  <tr key={d.id} className={`row-${state}`}>
                    <th scope="row">
                      <Link to={`/objets/${d.id}`}>{d.name}</Link>
                      <span className="ident">{d.externalId}</span>
                    </th>
                    <td data-label="État">
                      <StateBadge state={state} />
                    </td>
                    <td data-label="Dernier message">
                      {d.lastSeenAt ? (
                        <span className="last-seen">
                          <FreshnessBar value={fresh} />
                          <span>{formatAgo(d.lastSeenAt)}</span>
                        </span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td data-label="Batterie">
                      {battery ? (
                        <span className={battery.low ? 'battery battery-low' : 'battery'}>
                          {battery.label}
                          {battery.low && <span className="battery-flag"> faible</span>}
                        </span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td data-label="Signal">
                      <SignalMeter signal={d.signal} quality={signalQuality(d.signal)} />
                    </td>
                    <td data-label="Dernières valeurs">
                      {values.length ? (
                        <dl className="inline-values">
                          {values.map(([name, v]) => (
                            <div key={name}>
                              <dt>{measurementLabel(name)}</dt>
                              <dd>{formatValue(v.value)}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {visible.length === 0 && <p className="muted pad">Aucun objet ne correspond.</p>}
        </div>
      )}
    </div>
  )
}

function AddDeviceForm({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: (body: object) =>
      api(`/tenants/${tenantId}/devices`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['overview', tenantId] })
      onDone()
    },
  })
  const [source, setSource] = useState('chirpstack')

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    create.mutate({ name: f.get('name'), source, externalId: f.get('externalId') })
  }

  return (
    <form className="panel add-device" onSubmit={submit}>
      <label>
        Nom
        <input name="name" required maxLength={120} placeholder="Chambre froide 2" />
      </label>
      <label>
        Réseau
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="chirpstack">LoRaWAN (ChirpStack)</option>
          <option value="direct">Envoi direct (HTTP, MQTT)</option>
        </select>
      </label>
      <label>
        {source === 'chirpstack' ? 'DevEUI' : 'Identifiant'}
        <input
          name="externalId"
          required
          pattern={source === 'chirpstack' ? '[0-9A-Fa-f]{16}' : '[A-Za-z0-9._:\\-]{1,128}'}
          placeholder={source === 'chirpstack' ? '16 caractères hexadécimaux' : 'pompe-12'}
        />
      </label>
      <button className="button" type="submit" disabled={create.isPending}>
        Ajouter l’objet
      </button>
      {create.isError && (
        <p className="form-error" role="alert">
          {create.error.message}
        </p>
      )}
    </form>
  )
}
