import { lazy, Suspense, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SignalMeter } from '../components/DeviceBits'
import { GatewayStateBadge } from '../components/GatewayBits'
import { GatewayForm } from '../components/GatewayForm'
import { api } from '../lib/api'
import { signalQuality } from '../lib/device-state'
import { formatAgo, formatDateTime, formatNumber } from '../lib/format'
import { formatDuration, GATEWAY_STATE_LABEL, gatewaySignal } from '../lib/gateway'
import { useNetwork } from '../lib/queries'
import type { Gateway, GatewayIncident, GatewayState } from '../lib/types'

const GatewayMap = lazy(() => import('../components/GatewayMap'))

/** Les pannes d'abord, puis les passerelles jamais vues, puis les autres. */
const ORDER: Record<GatewayState, number> = { OFFLINE: 0, NEVER_SEEN: 1, ONLINE: 2 }

export function NetworkPage() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  const network = useNetwork()
  const incidents = useQuery({
    queryKey: ['network', 'incidents'],
    queryFn: () => api<GatewayIncident[]>('/network/incidents'),
    refetchInterval: 60_000,
  })
  const sync = useMutation({
    mutationFn: () => api('/network/sync', { method: 'POST' }),
    onSettled: () => client.invalidateQueries({ queryKey: ['network'] }),
  })

  if (network.isPending) return <div className="page" aria-busy="true" />
  if (network.isError)
    return (
      <div className="page">
        <h1>Réseau</h1>
        <p className="form-error">Supervision indisponible : {network.error.message}</p>
      </div>
    )

  const { supervision: sup, summary, gateways } = network.data
  // Instant de la dernière réponse : les durées avancent à chaque rafraîchissement.
  const now = network.dataUpdatedAt
  const sorted = [...gateways].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name, 'fr'),
  )
  const down = sorted.filter((g) => g.state === 'OFFLINE')

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Réseau</h1>
          <p className="muted">
            {!sup.enabled
              ? 'Aucun serveur réseau par défaut : les états ne sont pas mis à jour. Ajoutez-en un dans Serveurs réseau.'
              : sup.lastError
                ? `ChirpStack ne répond pas (${sup.lastError}). États de la dernière synchronisation.`
                : sup.lastSyncAt
                  ? `Synchronisé avec ChirpStack ${formatAgo(sup.lastSyncAt)}. Une passerelle muette depuis ${formatDuration(sup.offlineAfterSeconds * 1000)} passe hors ligne.`
                  : 'Première synchronisation en cours.'}
          </p>
        </div>
        <div className="form-actions">
          <Link className="button button-quiet" to="/reseau/couverture">
            Couverture
          </Link>
          <Link className="button button-quiet" to="/reseau/serveurs">
            Serveurs réseau
          </Link>
          {sup.enabled && (
            <button type="button" className="button" onClick={() => setAdding((v) => !v)}>
              {adding ? 'Fermer' : 'Ajouter une passerelle'}
            </button>
          )}
          {sup.enabled && (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => sync.mutate()}
              disabled={sync.isPending}
            >
              {sync.isPending ? 'Actualisation…' : 'Actualiser'}
            </button>
          )}
        </div>
      </header>

      {adding && <GatewayForm onDone={(g) => navigate(`/reseau/${g.id}`)} />}

      <dl className="latest network-summary">
        <div>
          <dt>{GATEWAY_STATE_LABEL.ONLINE}</dt>
          <dd>
            {summary.online}
            <span className="of"> sur {summary.total}</span>
          </dd>
        </div>
        <div className={summary.offline ? 'is-down' : undefined}>
          <dt>{GATEWAY_STATE_LABEL.OFFLINE}</dt>
          <dd>{summary.offline}</dd>
        </div>
        <div>
          <dt>{GATEWAY_STATE_LABEL.NEVER_SEEN}</dt>
          <dd>{summary.neverSeen}</dd>
        </div>
        <div>
          <dt>Trames reçues en 24 h</dt>
          <dd>{formatNumber(summary.frames24h, 0)}</dd>
        </div>
      </dl>

      {down.length > 0 && (
        <section className="outages" aria-label="Passerelles hors ligne">
          {down.map((g) => (
            <p key={g.id}>
              <Link to={`/reseau/${g.id}`}>{g.name}</Link> est hors ligne depuis{' '}
              {formatDuration(now - new Date(g.lastSeenAt ?? g.stateSince).getTime())}
              {g.lastSeenAt && (
                <span className="muted"> (dernier signe le {formatDateTime(g.lastSeenAt)})</span>
              )}
              .
            </p>
          ))}
        </section>
      )}

      {gateways.length === 0 ? (
        <div className="empty">
          <h2>Aucune passerelle</h2>
          <p className="muted">
            Déclarez vos passerelles dans ChirpStack : elles apparaîtront ici à la synchronisation
            suivante, avec leur état et leur trafic.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="devices gateways">
            <thead>
              <tr>
                <th scope="col">Passerelle</th>
                <th scope="col">État</th>
                <th scope="col">Dernier signe</th>
                <th scope="col">Trames 24 h</th>
                <th scope="col">Objets entendus</th>
                <th scope="col">Signal moyen</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((g) => (
                <GatewayRow key={g.id} gateway={g} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {gateways.some((g) => g.latitude !== null) && (
        <section className="section">
          <h2>Carte des passerelles</h2>
          <Suspense fallback={<div className="map map-small" aria-busy="true" />}>
            <GatewayMap gateways={gateways} />
          </Suspense>
        </section>
      )}

      <section className="section">
        <h2>Incidents récents</h2>
        {incidents.data?.length ? (
          <IncidentList incidents={incidents.data} now={now} showGateway />
        ) : (
          <p className="muted">Aucune panne enregistrée.</p>
        )}
      </section>
    </div>
  )
}

function GatewayRow({ gateway: g }: { gateway: Gateway }) {
  const signal = gatewaySignal(g.last24h)
  return (
    <tr className={g.state === 'OFFLINE' ? 'row-offline' : undefined}>
      <th scope="row">
        <Link to={`/reseau/${g.id}`}>{g.name}</Link>
        <span className="ident">{g.id}</span>
      </th>
      <td data-label="État">
        <GatewayStateBadge state={g.state} />
      </td>
      <td data-label="Dernier signe">
        {g.lastSeenAt ? formatAgo(g.lastSeenAt) : <span className="muted">—</span>}
      </td>
      <td data-label="Trames 24 h">{formatNumber(g.last24h.frames, 0)}</td>
      <td data-label="Objets entendus">{g.last24h.devices}</td>
      <td data-label="Signal moyen">
        <SignalMeter signal={signal} quality={signalQuality(signal)} />
      </td>
    </tr>
  )
}

export function IncidentList({
  incidents,
  now,
  showGateway = false,
}: {
  incidents: GatewayIncident[]
  now: number
  showGateway?: boolean
}) {
  return (
    <ul className="incidents">
      {incidents.map((i) => {
        const end = i.endedAt ? new Date(i.endedAt).getTime() : now
        return (
          <li key={i.id} className={i.endedAt ? undefined : 'incident-open'}>
            {showGateway && (
              <Link to={`/reseau/${i.gatewayId}`}>{i.gateway?.name ?? i.gatewayId}</Link>
            )}
            <span>
              {formatDateTime(i.startedAt)}
              {i.endedAt ? ` → ${formatDateTime(i.endedAt)}` : ''}
            </span>
            <span className={i.endedAt ? 'muted' : 'incident-live'}>
              {i.endedAt
                ? `Coupure de ${formatDuration(end - new Date(i.startedAt).getTime())}`
                : `En cours depuis ${formatDuration(end - new Date(i.startedAt).getTime())}`}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
