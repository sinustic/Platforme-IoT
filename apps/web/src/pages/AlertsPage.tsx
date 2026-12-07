import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SeverityBadge, STATUS_LABEL } from '../components/AlertBits'
import { api } from '../lib/api'
import { formatAgo, formatDateTime, formatNumber, measurementLabel } from '../lib/format'
import { useActiveAlerts, useOverview } from '../lib/queries'
import { canAct, useSession } from '../lib/session'
import type { Alert, AlertRule } from '../lib/types'

type Tab = 'active' | 'resolved' | 'rules'

export function AlertsPage() {
  const { tenant } = useSession()
  const [tab, setTab] = useState<Tab>('active')
  const active = useActiveAlerts(tenant!.id)

  return (
    <div className="page">
      <header className="page-head">
        <h1>Alertes</h1>
      </header>
      <div className="segmented" role="tablist" aria-label="Vue">
        {(
          [
            ['active', `En cours`],
            ['resolved', 'Terminées'],
            ['rules', 'Règles'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
            {key === 'active' && <span className="count">{active.data?.length ?? 0}</span>}
          </button>
        ))}
      </div>
      {tab === 'active' && (
        <AlertList query={active} empty="Aucune alerte en cours. Tout va bien." />
      )}
      {tab === 'resolved' && <ResolvedAlerts tenantId={tenant!.id} />}
      {tab === 'rules' && <Rules tenantId={tenant!.id} />}
    </div>
  )
}

function ResolvedAlerts({ tenantId }: { tenantId: string }) {
  const query = useQuery({
    queryKey: ['alerts', tenantId, 'resolved'],
    queryFn: () => api<Alert[]>(`/tenants/${tenantId}/alerts?status=resolved`),
  })
  return <AlertList query={query} empty="Aucune alerte terminée pour l’instant." />
}

export function AlertList({
  query,
  empty,
}: {
  query: { data?: Alert[]; isPending: boolean; isError: boolean; error: Error | null }
  empty: string
}) {
  const { role } = useSession()
  const client = useQueryClient()
  const ack = useMutation({
    mutationFn: (id: string) => api<Alert>(`/alerts/${id}/acknowledge`, { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['alerts'] }),
  })

  if (query.isPending)
    return (
      <p className="muted" aria-busy="true">
        Chargement…
      </p>
    )
  if (query.isError)
    return <p className="form-error">Alertes indisponibles : {query.error?.message}</p>
  if (!query.data?.length) return <p className="empty-line">{empty}</p>

  return (
    <ul className="alerts">
      {query.data.map((a) => (
        <li
          key={a.id}
          className={`alert alert-${a.status.toLowerCase()} alert-${a.severity.toLowerCase()}`}
        >
          <SeverityBadge severity={a.severity} />
          <div className="alert-body">
            <p className="alert-title">
              <Link to={`/objets/${a.device.id}`}>{a.device.name}</Link>
              <span className="muted"> · {a.rule.name}</span>
            </p>
            <p className="alert-message">{shortMessage(a)}</p>
            <p className="muted small">
              {a.status === 'RESOLVED' && a.resolvedAt
                ? `Du ${formatDateTime(a.openedAt)} au ${formatDateTime(a.resolvedAt)}`
                : `Depuis ${formatAgo(a.openedAt)}`}
              {a.acknowledgedBy && `. Pris en charge par ${a.acknowledgedBy.name}`}
            </p>
          </div>
          <div className="alert-action">
            {a.status === 'OPEN' && canAct(role, 'OPERATOR') ? (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => ack.mutate(a.id)}
                disabled={ack.isPending && ack.variables === a.id}
              >
                Prendre en charge
              </button>
            ) : (
              <span className="alert-status">{STATUS_LABEL[a.status]}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Retire du texte du SMS ce que la ligne affiche déjà (préfixe, gravité, nom de l'objet). */
function shortMessage(a: Alert): string {
  let text = a.message.replace(/^\[SinusIoT\] [^:]+ : /, '')
  if (text.startsWith(a.device.name)) text = text.slice(a.device.name.length).replace(/^,?\s*/, '')
  // « n'a rien envoyé… » commence la phrase ; un nom de mesure garde sa casse.
  return a.rule.kind === 'SILENCE' ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

const OPERATOR_LABEL = {
  gt: 'supérieure à',
  gte: 'supérieure ou égale à',
  lt: 'inférieure à',
  lte: 'inférieure ou égale à',
} as const
const SILENCE_PRESETS = [
  [30, '30 minutes'],
  [60, '1 heure'],
  [180, '3 heures'],
  [360, '6 heures'],
  [1440, '24 heures'],
] as const

function describeRule(r: AlertRule): string {
  if (r.kind === 'SILENCE') {
    const preset = SILENCE_PRESETS.find(([m]) => m === r.silenceMinutes)
    return `Aucun message depuis ${preset ? preset[1] : `${r.silenceMinutes} min`}`
  }
  return `${measurementLabel(r.measurement ?? '')} ${OPERATOR_LABEL[r.operator!]} ${formatNumber(r.threshold ?? 0)}`
}

function Rules({ tenantId }: { tenantId: string }) {
  const { role } = useSession()
  const client = useQueryClient()
  const [adding, setAdding] = useState(false)
  const rules = useQuery({
    queryKey: ['alert-rules', tenantId],
    queryFn: () => api<AlertRule[]>(`/tenants/${tenantId}/alert-rules`),
  })
  const toggle = useMutation({
    mutationFn: (r: AlertRule) =>
      api(`/alert-rules/${r.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !r.enabled }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['alert-rules', tenantId] }),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/alert-rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['alert-rules', tenantId] }),
  })
  const editable = canAct(role, 'OPERATOR')

  return (
    <section className="rules">
      {editable && (
        <div>
          <button className="button" type="button" onClick={() => setAdding((v) => !v)}>
            {adding ? 'Fermer' : 'Créer une règle'}
          </button>
        </div>
      )}
      {adding && <RuleForm tenantId={tenantId} onDone={() => setAdding(false)} />}
      {rules.data?.length === 0 && !adding && (
        <div className="empty">
          <h2>Aucune règle</h2>
          <p className="muted">
            Une règle prévient par SMS ou par e-mail quand une mesure franchit un seuil (température
            d’une chambre froide au-dessus de 8 °C) ou quand un objet cesse d’émettre.
          </p>
        </div>
      )}
      {!!rules.data?.length && (
        <div className="table-wrap">
          <table className="rules-table">
            <thead>
              <tr>
                <th scope="col">Règle</th>
                <th scope="col">Condition</th>
                <th scope="col">Objets</th>
                <th scope="col">Prévenir</th>
                <th scope="col">Active</th>
                {editable && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rules.data.map((r) => (
                <tr key={r.id} className={r.enabled ? '' : 'row-disabled'}>
                  <th scope="row">
                    {r.name}
                    <span className="ident">
                      <SeverityBadge severity={r.severity} />
                    </span>
                  </th>
                  <td>{describeRule(r)}</td>
                  <td>
                    {r.device ? (
                      <Link to={`/objets/${r.device.id}`}>{r.device.name}</Link>
                    ) : (
                      'Tous les objets'
                    )}
                  </td>
                  <td className="recipients">
                    {[...r.smsTo, ...r.emailTo].join(', ') || (
                      <span className="muted">personne (alerte visible ici seulement)</span>
                    )}
                  </td>
                  <td>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        disabled={!editable || toggle.isPending}
                        onChange={() => toggle.mutate(r)}
                      />
                      <span className="visually-hidden">Règle active</span>
                    </label>
                  </td>
                  {editable && (
                    <td>
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Supprimer la règle « ${r.name} » et son historique d’alertes ?`,
                            )
                          )
                            remove.mutate(r.id)
                        }}
                      >
                        Supprimer
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

const splitList = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)

function RuleForm({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const client = useQueryClient()
  const overview = useOverview(tenantId)
  const [kind, setKind] = useState<'THRESHOLD' | 'SILENCE'>('THRESHOLD')
  const measurements = useMemo(
    () =>
      [
        ...new Set(
          (overview.data ?? []).flatMap((d) =>
            Object.entries(d.latest)
              .filter(([, v]) => typeof v.value === 'number')
              .map(([n]) => n),
          ),
        ),
      ].sort(),
    [overview.data],
  )
  const create = useMutation({
    mutationFn: (body: object) =>
      api(`/tenants/${tenantId}/alert-rules`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alert-rules', tenantId] })
      onDone()
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const deviceId = String(f.get('deviceId') || '') || undefined
    const common = {
      name: f.get('name'),
      kind,
      severity: f.get('severity'),
      deviceId,
      smsTo: splitList(f.get('smsTo')),
      emailTo: splitList(f.get('emailTo')),
    }
    create.mutate(
      kind === 'THRESHOLD'
        ? {
            ...common,
            measurement: f.get('measurement'),
            operator: f.get('operator'),
            threshold: Number(String(f.get('threshold')).replace(',', '.')),
          }
        : { ...common, silenceMinutes: Number(f.get('silenceMinutes')) },
    )
  }

  return (
    <form className="panel rule-form" onSubmit={submit}>
      <fieldset className="kind">
        <legend>Prévenir quand</legend>
        <label className="radio">
          <input
            type="radio"
            name="kind"
            checked={kind === 'THRESHOLD'}
            onChange={() => setKind('THRESHOLD')}
          />
          une mesure franchit un seuil
        </label>
        <label className="radio">
          <input
            type="radio"
            name="kind"
            checked={kind === 'SILENCE'}
            onChange={() => setKind('SILENCE')}
          />
          un objet n’envoie plus rien
        </label>
      </fieldset>

      <div className="rule-grid">
        <label>
          Nom de la règle
          <input
            name="name"
            required
            minLength={2}
            maxLength={120}
            placeholder={kind === 'THRESHOLD' ? 'Chaîne du froid' : 'Objet muet'}
          />
        </label>
        <label>
          Objets
          <select name="deviceId" defaultValue="">
            <option value="">Tous les objets</option>
            {overview.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {kind === 'THRESHOLD' ? (
          <>
            <label>
              Mesure
              <input
                name="measurement"
                required
                list="measurement-names"
                placeholder="temperature"
              />
              <datalist id="measurement-names">
                {measurements.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>
            <label>
              Comparaison
              <select name="operator" defaultValue="gt">
                {Object.entries(OPERATOR_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Seuil
              <input
                name="threshold"
                required
                inputMode="decimal"
                pattern="-?[0-9]+([.,][0-9]+)?"
                placeholder="8"
              />
            </label>
          </>
        ) : (
          <label>
            Délai sans message
            <select name="silenceMinutes" defaultValue={360}>
              {SILENCE_PRESETS.map(([m, label]) => (
                <option key={m} value={m}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Gravité
          <select name="severity" defaultValue="WARNING">
            <option value="INFO">Info</option>
            <option value="WARNING">Attention</option>
            <option value="CRITICAL">Critique</option>
          </select>
        </label>
        <label>
          SMS à
          <input name="smsTo" placeholder="+2290197000000" />
          <span className="hint">Format international, séparés par des virgules</span>
        </label>
        <label>
          E-mail à
          <input name="emailTo" placeholder="astreinte@exemple.bj" />
          <span className="hint">Séparés par des virgules</span>
        </label>
      </div>
      <div className="form-actions">
        <button className="button" type="submit" disabled={create.isPending}>
          Créer la règle
        </button>
        {create.isError && (
          <p className="form-error" role="alert">
            {create.error.message}
          </p>
        )}
      </div>
    </form>
  )
}
