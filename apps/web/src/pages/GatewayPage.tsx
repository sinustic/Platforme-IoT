import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart } from '../components/BarChart'
import { SignalMeter } from '../components/DeviceBits'
import { GatewayStateBadge } from '../components/GatewayBits'
import { GatewayForm } from '../components/GatewayForm'
import { api } from '../lib/api'
import { signalQuality } from '../lib/device-state'
import { formatAgo, formatNumber } from '../lib/format'
import { formatDuration, gatewaySignal, sfLabel } from '../lib/gateway'
import type {
  Gateway,
  GatewayDetail,
  GatewayRadio,
  GatewayTraffic,
  NetworkPeriod,
} from '../lib/types'
import { IncidentList } from './NetworkPage'

const PERIODS: { key: NetworkPeriod; label: string }[] = [
  { key: '24h', label: '24 heures' },
  { key: '7d', label: '7 jours' },
  { key: '30d', label: '30 jours' },
]

const dB = (v: number | null, unit: string) => (v === null ? '—' : `${formatNumber(v, 1)} ${unit}`)

export function GatewayPage() {
  const { id } = useParams()
  const [period, setPeriod] = useState<NetworkPeriod>('24h')
  const gateway = useQuery({
    queryKey: ['network', 'gateway', id],
    queryFn: () => api<GatewayDetail>(`/network/gateways/${id}`),
    refetchInterval: 30_000,
  })
  const traffic = useQuery({
    queryKey: ['network', 'traffic', id, period],
    queryFn: () => api<GatewayTraffic>(`/network/gateways/${id}/traffic?period=${period}`),
  })
  const radio = useQuery({
    queryKey: ['network', 'radio', id, period],
    queryFn: () => api<GatewayRadio>(`/network/gateways/${id}/radio?period=${period}`),
  })

  if (gateway.isError)
    return (
      <div className="page">
        <p className="form-error">{gateway.error.message}</p>
        <Link to="/reseau">Retour au réseau</Link>
      </div>
    )
  if (!gateway.data) return <div className="page" aria-busy="true" />
  const g = gateway.data
  const now = gateway.dataUpdatedAt
  const since =
    now - new Date(g.state === 'OFFLINE' && g.lastSeenAt ? g.lastSeenAt : g.stateSince).getTime()

  const rx = traffic.data?.points.reduce((n, p) => n + p.rx, 0) ?? 0
  const tx = traffic.data?.points.reduce((n, p) => n + (p.tx ?? 0), 0) ?? 0
  const sfTotal = radio.data?.spreadingFactors.reduce((n, s) => n + s.frames, 0) ?? 0

  return (
    <div className="page">
      <nav className="crumbs">
        <Link to="/reseau">Réseau</Link>
      </nav>
      <header className="page-head device-head">
        <div>
          <h1>{g.name}</h1>
          <p className="muted">
            Passerelle LoRaWAN <span className="ident">{g.id}</span>
          </p>
          {g.description && <p>{g.description}</p>}
        </div>
        <div className="device-status">
          <GatewayStateBadge state={g.state} />
          <span className="muted">
            {g.state === 'NEVER_SEEN'
              ? 'Aucun signe depuis sa déclaration'
              : g.state === 'OFFLINE'
                ? `Muette depuis ${formatDuration(since)}`
                : `En ligne depuis ${formatDuration(since)}, dernier signe ${formatAgo(g.lastSeenAt!)}`}
          </span>
        </div>
      </header>

      <div className="segmented" role="group" aria-label="Période">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={period === p.key}
            onClick={() => setPeriod(p.key)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <section className="section">
        <div className="history-head">
          <h2>Trafic</h2>
          {traffic.data && (
            <p className="muted small">
              {formatNumber(rx, 0)} trames reçues
              {traffic.data.source === 'network-server'
                ? `, ${formatNumber(tx, 0)} émises vers les objets`
                : ' des objets SinusIoT (ChirpStack non relié)'}
            </p>
          )}
        </div>
        {traffic.isPending ? (
          <div className="chart-empty" aria-busy="true" />
        ) : traffic.isError ? (
          <p className="form-error">{traffic.error.message}</p>
        ) : traffic.data.points.length === 0 ? (
          <p className="chart-empty muted">Aucune trame sur la période.</p>
        ) : (
          <BarChart
            bars={traffic.data.points.map((p) => ({ time: p.time, value: p.rx }))}
            bucket={traffic.data.bucket}
            label="Trames reçues"
            unit="trames reçues"
          />
        )}
      </section>

      <section className="section">
        <h2>Qualité radio</h2>
        {radio.data && radio.data.frames > 0 ? (
          <div className="radio-quality">
            <dl className="latest">
              <div>
                <dt>SNR médian</dt>
                <dd>{dB(radio.data.snr.p50, 'dB')}</dd>
                <dd className="small muted">10 % des trames sous {dB(radio.data.snr.p10, 'dB')}</dd>
              </div>
              <div>
                <dt>RSSI médian</dt>
                <dd>{dB(radio.data.rssi.p50, 'dBm')}</dd>
                <dd className="small muted">
                  10 % des trames sous {dB(radio.data.rssi.p10, 'dBm')}
                </dd>
              </div>
            </dl>
            <div>
              <h3>Facteurs d’étalement</h3>
              <p className="muted small">
                Un SF élevé signale des objets éloignés : leurs trames durent plus longtemps et
                occupent davantage le canal.
              </p>
              <ul className="sf-bars">
                {radio.data.spreadingFactors.map((s) => {
                  const share = sfTotal ? s.frames / sfTotal : 0
                  return (
                    <li key={s.spreadingFactor ?? 'x'}>
                      <span className="sf-name">{sfLabel(s.spreadingFactor)}</span>
                      <span className="sf-track">
                        <span style={{ inlineSize: `${Math.max(1, share * 100)}%` }} />
                      </span>
                      <span className="sf-value">
                        {formatNumber(share * 100, 0)} %
                        <span className="muted"> ({formatNumber(s.frames, 0)})</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        ) : (
          <p className="muted">
            Aucune trame d’objet SinusIoT reçue par cette passerelle sur la période.
          </p>
        )}
      </section>

      {radio.data && radio.data.devices.length > 0 && (
        <section className="section">
          <h2>Objets entendus</h2>
          <p className="muted small">Les objets les moins bien reçus d’abord.</p>
          <div className="table-wrap">
            <table className="devices">
              <thead>
                <tr>
                  <th scope="col">Objet</th>
                  <th scope="col">Espace</th>
                  <th scope="col">Trames</th>
                  <th scope="col">Signal moyen</th>
                </tr>
              </thead>
              <tbody>
                {radio.data.devices.map((d) => {
                  const signal = gatewaySignal(d)
                  return (
                    <tr key={d.deviceId}>
                      <th scope="row">
                        <Link to={`/objets/${d.deviceId}`}>{d.name}</Link>
                      </th>
                      <td data-label="Espace">{d.tenantName}</td>
                      <td data-label="Trames">{formatNumber(d.frames, 0)}</td>
                      <td data-label="Signal moyen">
                        <SignalMeter signal={signal} quality={signalQuality(signal)} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="section">
        <h2>Pannes</h2>
        {g.incidents.length ? (
          <IncidentList incidents={g.incidents} now={now} />
        ) : (
          <p className="muted">Aucune panne enregistrée pour cette passerelle.</p>
        )}
      </section>

      <GatewaySettings gateway={g} />
    </div>
  )
}

/** Nom, description, position ; suppression dans le serveur réseau. */
function GatewaySettings({ gateway }: { gateway: Gateway }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [saved, setSaved] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const remove = useMutation({
    mutationFn: () => api(`/network/gateways/${gateway.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['network'] })
      void navigate('/reseau')
    },
  })
  return (
    <section className="section" aria-labelledby="gateway-settings-title">
      <h2 id="gateway-settings-title">Réglages</h2>
      <GatewayForm
        key={gateway.id}
        gateway={gateway}
        onDone={(g) => {
          client.setQueryData(['network', 'gateway', g.id], (cur: object | undefined) => ({
            ...cur,
            ...g,
          }))
          setSaved(true)
        }}
      />
      {saved && (
        <p className="small" role="status">
          Réglages enregistrés dans le serveur réseau.
        </p>
      )}
      <div className="danger-zone">
        <p className="muted small">
          Supprimer la passerelle la retire du serveur réseau : elle ne relaie plus aucune trame.
          Son historique de pannes est effacé.
        </p>
        {confirming ? (
          <div className="form-actions">
            <button
              type="button"
              className="button button-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Suppression…' : 'Confirmer la suppression'}
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setConfirming(false)}
            >
              Annuler
            </button>
          </div>
        ) : (
          <button type="button" className="button button-quiet" onClick={() => setConfirming(true)}>
            Supprimer la passerelle
          </button>
        )}
        {remove.isError && (
          <p className="form-error" role="alert">
            {remove.error.message}
          </p>
        )}
      </div>
    </section>
  )
}
