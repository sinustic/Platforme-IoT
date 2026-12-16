import { useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api, download } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useSession } from '../lib/session'
import type { QualityReport, Verdict } from '../lib/types'

const PERIODS = [
  { days: 1, label: '24 dernières heures' },
  { days: 7, label: '7 derniers jours' },
  { days: 30, label: '30 derniers jours' },
  { days: 100, label: '100 derniers jours' },
]

const VERDICT_LABEL: Record<Verdict, string> = {
  ok: 'Cible atteinte',
  ko: 'Sous la cible',
  na: 'Non mesurable',
}

const pct = (v: number | null, digits = 1) =>
  v === null ? '—' : `${formatNumber(v * 100, digits)} %`

/** « 75 s », « 2 min 05 s ». */
function seconds(v: number | null): string {
  if (v === null) return '—'
  if (v < 60) return `${v} s`
  const m = Math.floor(v / 60)
  const s = Math.round(v % 60)
  return s ? `${m} min ${String(s).padStart(2, '0')} s` : `${m} min`
}

function days(v: number | null): string {
  if (v === null) return '—'
  if (v >= 365) return `${formatNumber(v / 365, 1)} ans`
  return `${formatNumber(v, v < 10 ? 1 : 0)} j`
}

function VerdictMark({ v }: { v: Verdict }) {
  return (
    <span className={`verdict verdict-${v}`}>
      <span aria-hidden="true">{v === 'ok' ? '✓' : v === 'ko' ? '✕' : '–'}</span>
      {VERDICT_LABEL[v]}
    </span>
  )
}

/**
 * Indicateurs de qualité de service de l'espace : de quoi documenter un
 * bilan de pilote (réception, délai des alertes SMS, disponibilité,
 * continuité, autonomie), avec export CSV.
 */
export function QualityPage() {
  const { tenant } = useSession()
  const [periodDays, setPeriodDays] = useState(30)
  // La fin de période est figée au choix, pour que l'écran et l'export concordent.
  const [to, setTo] = useState(() => new Date())
  const from = new Date(to.getTime() - periodDays * 86400_000)
  const q = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
  const report = useQuery({
    queryKey: ['quality', tenant!.id, q.toString()],
    queryFn: () => api<QualityReport>(`/tenants/${tenant!.id}/quality?${q}`),
  })
  const [exportError, setExportError] = useState<string | null>(null)

  async function exportCsv(table: 'devices' | 'alerts' | 'gateways') {
    setExportError(null)
    try {
      await download(
        `/tenants/${tenant!.id}/quality/export.csv?${q}&table=${table}&sep=semicolon`,
        `qualite-${table}.csv`,
      )
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Qualité de service</h1>
          <p className="muted">
            Indicateurs mesurés sur la période, comparés aux cibles du service. Le taux de réception
            s’appuie sur les compteurs de trames LoRaWAN.
          </p>
        </div>
        <div className="form-actions">
          <label>
            <span className="visually-hidden">Période</span>
            <select
              value={periodDays}
              onChange={(e) => {
                setPeriodDays(Number(e.target.value))
                setTo(new Date())
              }}
            >
              {PERIODS.map((p) => (
                <option key={p.days} value={p.days}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button button-quiet" onClick={() => setTo(new Date())}>
            Actualiser
          </button>
        </div>
      </header>

      {report.isPending && (
        <p className="muted" aria-busy="true">
          Calcul des indicateurs…
        </p>
      )}
      {report.isError && (
        <p className="form-error">Indicateurs indisponibles : {report.error.message}</p>
      )}
      {report.data && (
        <Report report={report.data} onExport={exportCsv} exportError={exportError} />
      )}
    </div>
  )
}

function Report({
  report: r,
  onExport,
  exportError,
}: {
  report: QualityReport
  onExport: (t: 'devices' | 'alerts' | 'gateways') => void
  exportError: string | null
}) {
  const s = r.summary
  const t = r.targets
  const cards: Array<{ label: string; value: string; target: string; v: Verdict; note?: string }> =
    [
      {
        label: 'Taux de réception',
        value: pct(s.deliveryRate),
        target: `≥ ${pct(t.deliveryRate, 0)}`,
        v: s.verdicts.delivery,
        note: s.devicesWithFrameCounter
          ? `${s.devicesMeetingDelivery} objet(s) sur ${s.devicesWithFrameCounter} à la cible`
          : 'Aucun objet avec compteur de trames',
      },
      {
        label: 'Délai mesure → SMS (max.)',
        value: seconds(s.alerts.maxSeconds),
        target: `≤ ${seconds(t.alertDelaySeconds)}`,
        v: s.verdicts.alertDelay,
        note: s.alerts.count
          ? `${s.alerts.withinTarget} SMS sur ${s.alerts.count} dans le délai · médiane ${seconds(s.alerts.medianSeconds)}`
          : 'Aucune alerte SMS sur la période',
      },
      {
        label: 'Disponibilité des passerelles (min.)',
        value: pct(s.gatewaysMinAvailability, 2),
        target: `≥ ${pct(t.gatewayAvailability, 0)}`,
        v: s.verdicts.availability,
        note: `${r.gateways.length} passerelle(s) utilisée(s)`,
      },
      {
        label: 'Trames en SF7 à SF9',
        value: pct(s.lowSfShare),
        target: `≥ ${pct(t.lowSfShare, 0)}`,
        v: s.verdicts.lowSf,
      },
      {
        label: 'Fonctionnement continu (min.)',
        value: days(s.continuousDaysMin),
        target: `${formatNumber(t.continuousDays, 0)} j`,
        v: s.verdicts.continuous,
        note: `Interruption au-delà de ${r.gapMinutes} min sans trame`,
      },
      {
        label: 'Autonomie projetée (min.)',
        value: days(s.autonomyDaysMin),
        target: `≥ ${days(t.autonomyDays)}`,
        v: s.verdicts.autonomy,
        note: 'Tendance de la batterie sur la période',
      },
    ]

  return (
    <>
      <p className="muted">
        Du {formatDateTime(r.from)} au {formatDateTime(r.to)} · {s.activeDevices} objet(s) actif(s)
        sur {s.devices}
      </p>
      <ul className="quality-cards" aria-label="Indicateurs">
        {cards.map((c) => (
          <li key={c.label} className={`panel quality-card is-${c.v}`}>
            <span className="quality-label">{c.label}</span>
            <strong className="quality-value">{c.value}</strong>
            <span className="quality-target">
              Cible {c.target} · <VerdictMark v={c.v} />
            </span>
            {c.note && <span className="muted small">{c.note}</span>}
          </li>
        ))}
      </ul>

      <section>
        <div className="history-head">
          <h2>Par objet</h2>
          <button type="button" className="button button-quiet" onClick={() => onExport('devices')}>
            Exporter (CSV)
          </button>
        </div>
        <div className="table-wrap">
          <table className="devices quality-table">
            <thead>
              <tr>
                <th scope="col">Objet</th>
                <th scope="col">Trames</th>
                <th scope="col">Réception</th>
                <th scope="col">Plus long silence</th>
                <th scope="col">Continu</th>
                <th scope="col">SF7–9</th>
                <th scope="col">Signal médian</th>
                <th scope="col">Autonomie projetée</th>
              </tr>
            </thead>
            <tbody>
              {r.devices.map((d) => (
                <tr key={d.deviceId}>
                  <th scope="row">
                    <Link to={`/objets/${d.deviceId}`}>{d.name}</Link>
                  </th>
                  <td data-label="Trames">
                    {formatNumber(d.frames, 0)}
                    {d.expected !== null && (
                      <span className="muted small">
                        {' '}
                        / {formatNumber(d.expected, 0)} attendues
                      </span>
                    )}
                  </td>
                  <td data-label="Réception" className={`is-${d.verdicts.delivery}`}>
                    {pct(d.deliveryRate)}
                  </td>
                  <td data-label="Plus long silence">
                    {d.longestGapMinutes === null
                      ? '—'
                      : `${formatNumber(d.longestGapMinutes, 0)} min`}
                  </td>
                  <td data-label="Continu">{days(d.continuousDays)}</td>
                  <td data-label="SF7–9" className={`is-${d.verdicts.lowSf}`}>
                    {pct(d.lowSfShare, 0)}
                  </td>
                  <td data-label="Signal médian">
                    {d.rssi === null
                      ? '—'
                      : `${formatNumber(d.rssi, 0)} dBm · ${formatNumber(d.snr ?? 0, 1)} dB`}
                  </td>
                  <td data-label="Autonomie projetée" className={`is-${d.verdicts.autonomy}`}>
                    {!d.battery
                      ? '—'
                      : d.battery.stable
                        ? 'Stable'
                        : d.battery.autonomyDays === null
                          ? 'Moins d’un jour de recul'
                          : days(d.battery.autonomyDays)}
                    {d.battery && (
                      <span className="muted small block">
                        {formatNumber(d.battery.last, d.battery.unit === 'V' ? 2 : 0)}{' '}
                        {d.battery.unit}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="history-head">
          <h2>Délais des alertes SMS</h2>
          <button type="button" className="button button-quiet" onClick={() => onExport('alerts')}>
            Exporter (CSV)
          </button>
        </div>
        {r.alertDelays.length === 0 ? (
          <p className="muted">
            Aucune alerte avec SMS envoyé sur la période. Déclenchez un test d’alerte pour mesurer
            le délai.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="devices">
              <thead>
                <tr>
                  <th scope="col">Objet</th>
                  <th scope="col">Règle</th>
                  <th scope="col">Mesure</th>
                  <th scope="col">SMS envoyé</th>
                  <th scope="col">Délai</th>
                </tr>
              </thead>
              <tbody>
                {[...r.alertDelays].reverse().map((a) => (
                  <tr key={a.alertId}>
                    <th scope="row">{a.deviceName}</th>
                    <td data-label="Règle">{a.rule}</td>
                    <td data-label="Mesure">{formatDateTime(a.measuredAt)}</td>
                    <td data-label="SMS envoyé">{formatDateTime(a.smsAt)}</td>
                    <td
                      data-label="Délai"
                      className={a.delaySeconds <= t.alertDelaySeconds ? 'is-ok' : 'is-ko'}
                    >
                      {seconds(a.delaySeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="history-head">
          <h2>Passerelles utilisées</h2>
          <button
            type="button"
            className="button button-quiet"
            onClick={() => onExport('gateways')}
          >
            Exporter (CSV)
          </button>
        </div>
        {r.gateways.length === 0 ? (
          <p className="muted">Aucune trame relayée par une passerelle connue sur la période.</p>
        ) : (
          <div className="table-wrap">
            <table className="devices">
              <thead>
                <tr>
                  <th scope="col">Passerelle</th>
                  <th scope="col">Disponibilité</th>
                  <th scope="col">Coupures</th>
                  <th scope="col">Durée hors ligne</th>
                </tr>
              </thead>
              <tbody>
                {r.gateways.map((g) => (
                  <tr key={g.id}>
                    <th scope="row">{g.name}</th>
                    <td data-label="Disponibilité" className={`is-${g.verdict}`}>
                      {pct(g.availability, 2)}
                    </td>
                    <td data-label="Coupures">{g.outages}</td>
                    <td data-label="Durée hors ligne">{formatNumber(g.downMinutes, 0)} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {exportError && (
        <p className="form-error" role="alert">
          {exportError}
        </p>
      )}
    </>
  )
}
