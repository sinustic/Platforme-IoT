import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, download } from '../lib/api'
import {
  currentMonth,
  formatCount,
  formatFcfa,
  isMonthOver,
  BILLING_MODE_LABEL,
  type BillingMode,
  monthLabel,
  type Plan,
  type PlanCode,
  type UsageReport,
} from '../lib/billing'
import { MonthPicker } from './UsagePage'
import './billing.css'

/** Offres, usage de tous les espaces et export pour la facturation. Opérateur de la plateforme. */
export function BillingPage() {
  const [month, setMonth] = useState(currentMonth())
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api<Plan[]>('/plans') })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Facturation</h1>
          <p className="muted">
            Grille des offres et usage mensuel de chaque espace. Chaque offre précise quels objets
            sont facturés ; les sous-espaces sont comptés avec leur espace.
          </p>
        </div>
      </header>
      <section className="section">
        <h2>Offres</h2>
        {plans.isError ? (
          <p className="form-error">{plans.error.message}</p>
        ) : (
          <div className="plan-grid">
            {plans.data?.map((p) => (
              <PlanCard key={p.code} plan={p} />
            ))}
          </div>
        )}
      </section>
      <MonthlyUsage month={month} setMonth={setMonth} plans={plans.data ?? []} />
    </div>
  )
}

function PlanCard({ plan: p }: { plan: Plan }) {
  const client = useQueryClient()
  const [editing, setEditing] = useState(false)
  const save = useMutation({
    mutationFn: (body: object) =>
      api(`/plans/${p.code}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['plans'] })
      void client.invalidateQueries({ queryKey: ['usage'] })
      setEditing(false)
    },
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const n = (k: string) => Number(f.get(k))
    save.mutate({
      name: f.get('name'),
      billingMode: f.get('billingMode') as BillingMode,
      pricePerDevice: n('pricePerDevice'),
      monthlyFee: n('monthlyFee'),
      smsIncluded: n('smsIncluded'),
      smsPrice: n('smsPrice'),
    })
  }

  if (!editing)
    return (
      <article className="panel plan-card">
        <h3>{p.name}</h3>
        {p.description && <p className="muted small">{p.description}</p>}
        <p className="plan-price">
          <strong>{formatFcfa(p.pricePerDevice)}</strong>
          <span className="muted small"> par objet et par mois</span>
        </p>
        <ul className="small plan-terms">
          <li>Facturés : {BILLING_MODE_LABEL[p.billingMode].toLowerCase()}</li>
          <li>
            {p.monthlyFee > 0 ? `Forfait ${formatFcfa(p.monthlyFee)} par mois` : 'Sans forfait'}
          </li>
          <li>
            {p.smsPrice > 0
              ? `${formatCount(p.smsIncluded)} SMS inclus, puis ${formatFcfa(p.smsPrice)} le SMS`
              : 'SMS d’alerte non facturés'}
          </li>
        </ul>
        <button type="button" className="link" onClick={() => setEditing(true)}>
          Modifier la grille
        </button>
      </article>
    )

  return (
    <form className="panel plan-card plan-form" onSubmit={submit}>
      <label>
        Nom
        <input name="name" defaultValue={p.name} required minLength={2} maxLength={60} />
      </label>
      <label>
        Objets facturés
        <select name="billingMode" defaultValue={p.billingMode}>
          {(Object.keys(BILLING_MODE_LABEL) as BillingMode[]).map((m) => (
            <option key={m} value={m}>
              {BILLING_MODE_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Prix par objet et par mois (FCFA)
        <input
          name="pricePerDevice"
          type="number"
          min={0}
          step={1}
          defaultValue={p.pricePerDevice}
          required
        />
      </label>
      <label>
        Forfait mensuel (FCFA)
        <input
          name="monthlyFee"
          type="number"
          min={0}
          step={1}
          defaultValue={p.monthlyFee}
          required
        />
      </label>
      <label>
        SMS inclus par mois
        <input
          name="smsIncluded"
          type="number"
          min={0}
          step={1}
          defaultValue={p.smsIncluded}
          required
        />
      </label>
      <label>
        Prix d’un SMS au-delà (FCFA)
        <input name="smsPrice" type="number" min={0} step={1} defaultValue={p.smsPrice} required />
      </label>
      <p className="muted small">Les relevés déjà clos gardent la grille de leur mois.</p>
      <div className="form-actions">
        <button className="button" type="submit" disabled={save.isPending}>
          Enregistrer
        </button>
        <button type="button" className="button button-quiet" onClick={() => setEditing(false)}>
          Annuler
        </button>
      </div>
      {save.isError && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  )
}

function MonthlyUsage({
  month,
  setMonth,
  plans,
}: {
  month: string
  setMonth: (m: string) => void
  plans: Plan[]
}) {
  const client = useQueryClient()
  const [exportError, setExportError] = useState<string | null>(null)
  const usage = useQuery({
    queryKey: ['usage', 'all', month],
    queryFn: () => api<UsageReport[]>(`/usage?month=${month}`),
  })
  const close = useMutation({
    mutationFn: () => api<{ closed: number }>(`/usage/close?month=${month}`, { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['usage'] }),
  })
  const rows = usage.data ?? []
  const total = rows.reduce((n, r) => n + r.charges.total, 0)
  const pending = rows.some((r) => r.provisional)

  async function exportCsv() {
    setExportError(null)
    try {
      await download(`/usage/export.csv?month=${month}`, `usage-${month}.csv`)
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section className="section">
      <div className="usage-head">
        <h2>Usage de {monthLabel(month)}</h2>
        <div className="usage-actions">
          <MonthPicker month={month} onChange={setMonth} />
          <button type="button" className="button button-quiet" onClick={() => void exportCsv()}>
            Exporter (CSV)
          </button>
          {isMonthOver(month) && pending && (
            <button
              type="button"
              className="button"
              disabled={close.isPending}
              onClick={() => close.mutate()}
            >
              Clore le mois
            </button>
          )}
        </div>
      </div>
      {exportError && <p className="form-error">{exportError}</p>}
      {close.isError && <p className="form-error">{close.error.message}</p>}
      {usage.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : usage.isError ? (
        <p className="form-error">{usage.error.message}</p>
      ) : rows.length === 0 ? (
        <p className="muted">Aucun espace.</p>
      ) : (
        <div className="table-scroll">
          <table className="members usage-table usage-keep">
            <thead>
              <tr>
                <th scope="col">Espace</th>
                <th scope="col">Offre</th>
                <th scope="col" className="num">
                  Objets facturés
                </th>
                <th scope="col" className="num">
                  Messages
                </th>
                <th scope="col" className="num">
                  SMS
                </th>
                <th scope="col" className="num">
                  Montant
                </th>
                <th scope="col">Relevé</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tenantId ?? r.slug}>
                  <td>
                    {r.name}
                    {r.spaces.length > 1 && (
                      <span className="muted small"> ({r.spaces.length - 1} sous-espaces)</span>
                    )}
                  </td>
                  <td>
                    {r.provisional && r.tenantId ? (
                      <PlanSelect
                        tenantId={r.tenantId}
                        current={r.plan?.code ?? null}
                        plans={plans}
                        name={r.name}
                      />
                    ) : (
                      (r.plan?.name ?? 'Aucune')
                    )}
                  </td>
                  <td className="num">
                    {formatCount(r.billedDevices)}
                    <span className="muted small"> / {formatCount(r.declaredDevices)}</span>
                  </td>
                  <td className="num">{formatCount(r.messages)}</td>
                  <td className="num">{formatCount(r.smsPlatform)}</td>
                  <td className="num">{formatFcfa(r.charges.total)}</td>
                  <td className={r.provisional ? 'muted' : 'usage-closed'}>
                    {r.provisional ? 'en cours' : 'clos'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="usage-lines-total">
                <th scope="row" colSpan={5}>
                  Total
                </th>
                <td className="num">{formatFcfa(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}

function PlanSelect({
  tenantId,
  current,
  plans,
  name,
}: {
  tenantId: string
  current: PlanCode | null
  plans: Plan[]
  name: string
}) {
  const client = useQueryClient()
  const set = useMutation({
    mutationFn: (planCode: PlanCode | null) =>
      api(`/tenants/${tenantId}/plan`, { method: 'PUT', body: JSON.stringify({ planCode }) }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['usage'] }),
  })
  return (
    <select
      aria-label={`Offre de ${name}`}
      value={current ?? ''}
      disabled={set.isPending}
      onChange={(e) => set.mutate((e.target.value || null) as PlanCode | null)}
    >
      <option value="">Aucune</option>
      {plans.map((p) => (
        <option key={p.code} value={p.code}>
          {p.name}
        </option>
      ))}
    </select>
  )
}
