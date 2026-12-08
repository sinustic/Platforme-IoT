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
import { randomAppKey, useDeviceProfiles, useOverview, useTenantNetwork } from '../lib/queries'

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
  const [source, setSource] = useState('chirpstack')
  const network = useTenantNetwork(tenantId)
  const linked = network.data?.linked === true
  const profiles = useDeviceProfiles(tenantId, linked)
  const otaa = (profiles.data ?? []).filter((p) => p.supportsOtaa)
  // Espace raccordé : SinusIoT crée aussi l'objet dans le serveur réseau.
  const [inNetwork, setInNetwork] = useState(true)
  const [appKey, setAppKey] = useState('')
  const [created, setCreated] = useState<{ name: string; appKey: string } | null>(null)
  const provision = source === 'chirpstack' && linked && inNetwork

  const create = useMutation({
    mutationFn: (body: { name: string }) =>
      api(`/tenants/${tenantId}/devices`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (_d, body) => {
      void client.invalidateQueries({ queryKey: ['overview', tenantId] })
      if (provision) {
        // La clé n'est conservée que par le serveur réseau : on la montre une fois.
        setCreated({ name: body.name, appKey })
        setAppKey('')
      } else onDone()
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = String(f.get('name'))
    const joinEui = String(f.get('joinEui') ?? '').trim()
    create.mutate({
      name,
      source,
      externalId: f.get('externalId'),
      ...(provision
        ? {
            lorawan: {
              deviceProfileId: f.get('deviceProfileId'),
              appKey,
              ...(joinEui ? { joinEui } : {}),
            },
          }
        : {}),
    } as { name: string })
  }

  if (created)
    return (
      <div className="panel add-device" role="status">
        <p className="form-note">
          <strong>{created.name}</strong> est créé dans SinusIoT et dans le serveur réseau. Notez
          son AppKey pour la programmer dans l’objet : SinusIoT ne la conserve pas.
        </p>
        <p className="form-note">
          <code className="ident">{created.appKey}</code>
        </p>
        <button className="button" type="button" onClick={onDone}>
          Terminé
        </button>
      </div>
    )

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
          <option value="lns">LoRaWAN (autre serveur réseau)</option>
          <option value="direct">Envoi direct (HTTP, MQTT)</option>
        </select>
      </label>
      <label>
        {source === 'direct' ? 'Identifiant' : 'DevEUI'}
        <input
          name="externalId"
          required
          pattern={source === 'direct' ? '[A-Za-z0-9._:\\-]{1,128}' : '[0-9A-Fa-f]{16}'}
          placeholder={source === 'direct' ? 'pompe-12' : '16 caractères hexadécimaux'}
        />
      </label>
      {source === 'lns' && (
        <p className="form-note muted small">
          Le serveur réseau envoie les trames de l’objet au format standard LoRaWAN de SinusIoT,
          avec une clé API de l’espace.
        </p>
      )}
      {source === 'chirpstack' && linked && (
        <fieldset className="lorawan-fields">
          <legend>
            <label className="switch">
              <input
                type="checkbox"
                checked={inNetwork}
                onChange={(e) => setInNetwork(e.target.checked)}
              />
              Créer aussi l’objet dans le serveur réseau
            </label>
          </legend>
          {inNetwork ? (
            otaa.length === 0 ? (
              <p className="form-note muted small">
                {profiles.isPending
                  ? 'Chargement des profils…'
                  : 'Aucun profil OTAA disponible : l’opérateur de la plateforme doit en créer un.'}
              </p>
            ) : (
              <>
                <label className="profile-field">
                  Profil d’objet
                  <select name="deviceProfileId" required>
                    {otaa.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>
                    JoinEUI <span className="muted small">(facultatif)</span>
                  </span>
                  <input name="joinEui" pattern="[0-9A-Fa-f]{16}" placeholder="0000000000000000" />
                </label>
                <label className="key-field">
                  AppKey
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
              </>
            )
          ) : (
            <p className="form-note muted small">
              L’objet doit déjà exister dans l’application de l’espace sur le serveur réseau.
            </p>
          )}
        </fieldset>
      )}
      <button
        className="button"
        type="submit"
        disabled={create.isPending || (provision && otaa.length === 0)}
      >
        {create.isPending ? 'Création…' : 'Ajouter l’objet'}
      </button>
      {create.isError && (
        <p className="form-error" role="alert">
          {create.error.message}
        </p>
      )}
    </form>
  )
}
