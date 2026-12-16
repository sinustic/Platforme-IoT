import { useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useSession } from '../lib/session'
import { currentMonth, formatCount, formatFcfa, monthLabel, type UsageReport } from '../lib/billing'
import './billing.css'

/** Offre de l'espace et usage du mois, base de la facture. Administrateurs d'un espace principal. */
export function UsagePage() {
  const { tenant } = useSession()
  const [month, setMonth] = useState(currentMonth())
  const isSub = !!tenant!.parentId
  const usage = useQuery({
    queryKey: ['usage', tenant!.id, month],
    queryFn: () => api<UsageReport>(`/tenants/${tenant!.id}/usage?month=${month}`),
    enabled: !isSub,
  })
  const history = useQuery({
    queryKey: ['usage', tenant!.id, 'history'],
    queryFn: () => api<UsageReport[]>(`/tenants/${tenant!.id}/usage/history`),
    enabled: !isSub,
  })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="muted small">
            <Link to="/espace">Espace</Link>
          </p>
          <h1>Offre et usage</h1>
          <p className="muted">
            Usage du mois et montant selon l’offre de l’espace. Les sous-espaces sont comptés avec
            l’espace.
          </p>
        </div>
        {!isSub && <MonthPicker month={month} onChange={setMonth} />}
      </header>
      {isSub ? (
        <div className="empty">
          <h2>Compté avec l’espace parent</h2>
          <p className="muted">
            L’usage de ce sous-espace figure sur le relevé de son espace parent, visible par ses
            administrateurs.
          </p>
        </div>
      ) : usage.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : usage.isError ? (
        <p className="form-error">{usage.error.message}</p>
      ) : (
        <>
          <UsageSummary report={usage.data} />
          <SpacesTable report={usage.data} />
          <History reports={history.data ?? []} />
        </>
      )}
    </div>
  )
}

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <label className="month-picker">
      Mois
      <input
        type="month"
        value={month}
        max={currentMonth()}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </label>
  )
}

function UsageSummary({ report: r }: { report: UsageReport }) {
  return (
    <section className="section">
      <div className="usage-figures">
        <div className="usage-figure">
          <span className="muted small">Offre</span>
          <strong>{r.plan ? r.plan.name : 'Aucune'}</strong>
          <span className="muted small">
            {r.plan ? `${formatFcfa(r.plan.pricePerDevice)} par objet et par mois` : 'non facturé'}
          </span>
        </div>
        <div className="usage-figure">
          <span className="muted small">Objets facturés</span>
          <strong>{formatCount(r.billedDevices)}</strong>
          <span className="muted small">
            {r.billingMode === 'REGISTERED'
              ? `objets non désactivés, sur ${formatCount(r.declaredDevices)} enregistrés`
              : `objets qui ont émis, sur ${formatCount(r.declaredDevices)} enregistrés`}
          </span>
        </div>
        <div className="usage-figure">
          <span className="muted small">Messages reçus</span>
          <strong>{formatCount(r.messages)}</strong>
          <span className="muted small">{formatCount(r.smsPlatform)} SMS d’alerte envoyés</span>
        </div>
        <div className="usage-figure usage-total">
          <span className="muted small">
            {r.provisional ? 'Montant estimé à ce jour' : 'Montant du relevé'}
          </span>
          <strong>{formatFcfa(r.charges.total)}</strong>
          <span className={`small ${r.provisional ? 'muted' : 'usage-closed'}`}>
            {r.provisional ? `${monthLabel(r.month)}, en cours` : `${monthLabel(r.month)}, clos`}
          </span>
        </div>
      </div>
      {r.plan && <ChargeLines report={r} />}
    </section>
  )
}

export function ChargeLines({ report: r }: { report: UsageReport }) {
  const p = r.plan!
  return (
    <table className="members usage-lines">
      <caption className="visually-hidden">Détail du montant</caption>
      <tbody>
        {p.monthlyFee > 0 && (
          <tr>
            <th scope="row">Forfait mensuel</th>
            <td />
            <td className="num">{formatFcfa(r.charges.fee)}</td>
          </tr>
        )}
        <tr>
          <th scope="row">Objets facturés</th>
          <td className="muted">
            {formatCount(r.billedDevices)} × {formatFcfa(p.pricePerDevice)}
          </td>
          <td className="num">{formatFcfa(r.charges.devices)}</td>
        </tr>
        {p.smsPrice > 0 && (
          <tr>
            <th scope="row">SMS au-delà des {formatCount(p.smsIncluded)} inclus</th>
            <td className="muted">
              {formatCount(r.charges.smsBilled)} × {formatFcfa(p.smsPrice)}
            </td>
            <td className="num">{formatFcfa(r.charges.sms)}</td>
          </tr>
        )}
        <tr className="usage-lines-total">
          <th scope="row">Total</th>
          <td />
          <td className="num">{formatFcfa(r.charges.total)}</td>
        </tr>
      </tbody>
    </table>
  )
}

function SpacesTable({ report: r }: { report: UsageReport }) {
  if (r.spaces.length < 2) return null
  return (
    <section className="section">
      <h2>Par espace</h2>
      <div className="table-scroll">
        <table className="members usage-keep">
          <thead>
            <tr>
              <th scope="col">Espace</th>
              <th scope="col" className="num">
                Facturés
              </th>
              <th scope="col" className="num">
                Ont émis
              </th>
              <th scope="col" className="num">
                Non désactivés
              </th>
              <th scope="col" className="num">
                Enregistrés
              </th>
              <th scope="col" className="num">
                Messages
              </th>
            </tr>
          </thead>
          <tbody>
            {r.spaces.map((s, i) => (
              <tr key={s.tenantId}>
                <td>{i === 0 ? s.name : `↳ ${s.name}`}</td>
                <td className="num">{formatCount(s.billedDevices)}</td>
                <td className="num">{formatCount(s.activeDevices)}</td>
                <td className="num">{formatCount(s.enabledDevices)}</td>
                <td className="num">{formatCount(s.declaredDevices)}</td>
                <td className="num">{formatCount(s.messages)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function History({ reports }: { reports: UsageReport[] }) {
  return (
    <section className="section">
      <h2>Relevés clos</h2>
      {reports.length === 0 ? (
        <p className="muted">
          Aucun relevé pour l’instant. Chaque mois est clos le 1er du mois suivant.
        </p>
      ) : (
        <div className="table-scroll">
          <table className="members">
            <thead>
              <tr>
                <th scope="col">Mois</th>
                <th scope="col">Offre</th>
                <th scope="col" className="num">
                  Objets facturés
                </th>
                <th scope="col" className="num">
                  Montant
                </th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.month}>
                  <td>{monthLabel(r.month)}</td>
                  <td>{r.plan?.name ?? 'Aucune'}</td>
                  <td className="num">{formatCount(r.billedDevices)}</td>
                  <td className="num">{formatFcfa(r.charges.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
