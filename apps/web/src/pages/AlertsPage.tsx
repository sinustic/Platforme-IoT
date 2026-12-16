import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SeverityBadge, STATUS_LABEL } from '../components/AlertBits'
import { api } from '../lib/api'
import { formatAgo, formatDateTime } from '../lib/format'
import { useActiveAlerts, useOverview } from '../lib/queries'
import { canAct, useSession } from '../lib/session'
import { describeRepeat, describeRule, OPERATOR_LABEL, RANGE } from '../lib/alert-rule'
import type { Alert, AlertOperator, AlertRule, AlertRuleKind, AlertRuleTest } from '../lib/types'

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
              {a.status === 'OPEN' &&
                a.reminderCount > 0 &&
                `. ${a.reminderCount} relance${a.reminderCount > 1 ? 's' : ''} envoyée${a.reminderCount > 1 ? 's' : ''}`}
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

const SILENCE_PRESETS = [
  [30, '30 minutes'],
  [60, '1 heure'],
  [180, '3 heures'],
  [360, '6 heures'],
  [1440, '24 heures'],
] as const
const WINDOW_PRESETS = [
  [30, '30 minutes'],
  [60, '1 heure'],
  [180, '3 heures'],
  [360, '6 heures'],
] as const
const DURATION_PRESETS = [
  [0, 'tout de suite'],
  [5, 'pendant 5 minutes'],
  [15, 'pendant 15 minutes'],
  [30, 'pendant 30 minutes'],
  [60, 'pendant 1 heure'],
] as const
const REPEAT_PRESETS = [
  [0, 'non'],
  [10, 'toutes les 10 minutes'],
  [15, 'toutes les 15 minutes'],
  [30, 'toutes les 30 minutes'],
  [60, 'toutes les heures'],
] as const

const KINDS: [AlertRuleKind, string, string][] = [
  ['THRESHOLD', 'une mesure franchit un seuil ou sort d’une plage', 'Chaîne du froid'],
  ['RATE', 'une mesure monte ou baisse trop vite', 'Montée des eaux'],
  ['STATE', 'un capteur change d’état', 'Départ de feu'],
  ['SILENCE', 'un objet n’envoie plus rien', 'Objet muet'],
]

function Rules({ tenantId }: { tenantId: string }) {
  const { role } = useSession()
  const client = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [tested, setTested] = useState<Record<string, AlertRuleTest>>({})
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
  const test = useMutation({
    mutationFn: (id: string) => api<AlertRuleTest>(`/alert-rules/${id}/test`, { method: 'POST' }),
    onSuccess: (result, id) => {
      setTested((t) => ({ ...t, [id]: result }))
      void client.invalidateQueries({ queryKey: ['alert-rules', tenantId] })
    },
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
            Une règle prévient par SMS ou par e-mail quand une mesure franchit un seuil (chambre
            froide hors de 2 à 8 °C), monte trop vite (niveau d’une rivière), quand un capteur
            change d’état (détecteur de fumée) ou quand un objet cesse d’émettre.
          </p>
        </div>
      )}
      {test.isError && (
        <p className="form-error" role="alert">
          Essai impossible : {test.error.message}
        </p>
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
              {rules.data.map((r) => {
                const repeat = describeRepeat(r)
                const last = tested[r.id]
                return (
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
                      {repeat && (
                        <span className="rule-note">
                          {repeat}
                          {r.escalateSmsTo.length > 0 &&
                            `, puis aussi ${r.escalateSmsTo.join(', ')}`}
                        </span>
                      )}
                      {r.lastTestAt && (
                        <span className={`rule-note ${r.lastTestOk ? '' : 'form-error'}`}>
                          {r.lastTestOk ? '✓' : '✗'} Essai du {formatDateTime(r.lastTestAt)}
                          {!r.lastTestOk && last && (
                            <>
                              {' '}
                              :{' '}
                              {last.results
                                .filter((x) => !x.ok)
                                .map((x) => `${x.to} (${x.error})`)
                                .join(', ')}
                            </>
                          )}
                        </span>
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
                      <td className="rule-actions">
                        {r.smsTo.length + r.emailTo.length + r.escalateSmsTo.length > 0 && (
                          <button
                            type="button"
                            className="link"
                            disabled={test.isPending && test.variables === r.id}
                            onClick={() => test.mutate(r.id)}
                          >
                            {test.isPending && test.variables === r.id ? 'Envoi…' : 'Tester'}
                          </button>
                        )}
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
                )
              })}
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

const decimal = (v: FormDataEntryValue | null) => Number(String(v ?? '').replace(',', '.'))
const DECIMAL = '-?[0-9]+([.,][0-9]+)?'

function RuleForm({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const client = useQueryClient()
  const overview = useOverview(tenantId)
  const [kind, setKind] = useState<AlertRuleKind>('THRESHOLD')
  const [operator, setOperator] = useState<AlertOperator>('gt')
  const [state, setState] = useState('true')
  const [repeat, setRepeat] = useState(0)
  const measurements = useMemo(
    () =>
      [
        ...new Set(
          (overview.data ?? []).flatMap((d) =>
            Object.entries(d.latest)
              .filter(([, v]) =>
                kind === 'STATE' ? typeof v.value !== 'number' : typeof v.value === 'number',
              )
              .map(([n]) => n),
          ),
        ),
      ].sort(),
    [overview.data, kind],
  )
  const create = useMutation({
    mutationFn: (body: object) =>
      api(`/tenants/${tenantId}/alert-rules`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alert-rules', tenantId] })
      onDone()
    },
  })
  const range = kind === 'THRESHOLD' && RANGE.includes(operator)

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const deviceId = String(f.get('deviceId') || '') || undefined
    const body: Record<string, unknown> = {
      name: f.get('name'),
      kind,
      severity: f.get('severity'),
      deviceId,
      smsTo: splitList(f.get('smsTo')),
      emailTo: splitList(f.get('emailTo')),
    }
    if (repeat) {
      body.repeatMinutes = repeat
      body.maxRepeats = Number(f.get('maxRepeats'))
      body.escalateSmsTo = splitList(f.get('escalateSmsTo'))
    }
    if (kind === 'SILENCE') {
      body.silenceMinutes = Number(f.get('silenceMinutes'))
    } else {
      body.measurement = f.get('measurement')
      body.durationMinutes = Number(f.get('durationMinutes'))
    }
    if (kind === 'THRESHOLD') {
      body.operator = operator
      body.threshold = decimal(f.get('threshold'))
      if (range) body.thresholdHigh = decimal(f.get('thresholdHigh'))
    }
    if (kind === 'RATE') {
      const down = f.get('direction') === 'down'
      const speed = Math.abs(decimal(f.get('threshold')))
      body.operator = down ? 'lt' : 'gt'
      body.threshold = down ? -speed : speed
      body.windowMinutes = Number(f.get('windowMinutes'))
    }
    if ((kind === 'THRESHOLD' || kind === 'RATE') && f.get('hysteresis'))
      body.hysteresis = decimal(f.get('hysteresis'))
    if (kind === 'STATE')
      body.stateValue = state === 'other' ? String(f.get('stateText') ?? '').trim() : state
    create.mutate(body)
  }

  const placeholder = KINDS.find(([k]) => k === kind)![2]

  return (
    <form className="panel rule-form" onSubmit={submit}>
      <fieldset className="kind">
        <legend>Prévenir quand</legend>
        {KINDS.map(([k, label]) => (
          <label className="radio" key={k}>
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
            {label}
          </label>
        ))}
      </fieldset>

      <div className="rule-grid">
        <label>
          Nom de la règle
          <input name="name" required minLength={2} maxLength={120} placeholder={placeholder} />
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
        {kind !== 'SILENCE' && (
          <label>
            Mesure
            <input
              name="measurement"
              required
              list="measurement-names"
              placeholder={
                kind === 'STATE' ? 'fumee' : kind === 'RATE' ? 'niveau_cm' : 'temperature'
              }
            />
            <datalist id="measurement-names">
              {measurements.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
        )}
        {kind === 'THRESHOLD' && (
          <>
            <label>
              Comparaison
              <select
                name="operator"
                value={operator}
                onChange={(e) => setOperator(e.target.value as AlertOperator)}
              >
                {Object.entries(OPERATOR_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {range ? 'De' : 'Seuil'}
              <input
                name="threshold"
                required
                inputMode="decimal"
                pattern={DECIMAL}
                placeholder={range ? '2' : '8'}
              />
            </label>
            {range && (
              <label>
                À
                <input
                  name="thresholdHigh"
                  required
                  inputMode="decimal"
                  pattern={DECIMAL}
                  placeholder="8"
                />
              </label>
            )}
          </>
        )}
        {kind === 'RATE' && (
          <>
            <label>
              Sens
              <select name="direction" defaultValue="up">
                <option value="up">monte de plus de</option>
                <option value="down">baisse de plus de</option>
              </select>
            </label>
            <label>
              Variation par heure
              <input
                name="threshold"
                required
                inputMode="decimal"
                pattern={DECIMAL}
                placeholder="20"
              />
              <span className="hint">Dans l’unité de la mesure (20 cm par heure)</span>
            </label>
            <label>
              Calculée sur
              <select name="windowMinutes" defaultValue={60}>
                {WINDOW_PRESETS.map(([m, label]) => (
                  <option key={m} value={m}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {kind === 'STATE' && (
          <>
            <label>
              État qui déclenche
              <select name="state" value={state} onChange={(e) => setState(e.target.value)}>
                <option value="true">allumé (vrai, 1, on)</option>
                <option value="false">éteint (faux, 0, off)</option>
                <option value="other">un texte précis…</option>
              </select>
            </label>
            {state === 'other' && (
              <label>
                Texte attendu
                <input name="stateText" required maxLength={60} placeholder="alarme" />
                <span className="hint">Sans tenir compte des majuscules</span>
              </label>
            )}
          </>
        )}
        {kind === 'SILENCE' && (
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
        {kind !== 'SILENCE' && (
          <label>
            Alerter
            <select name="durationMinutes" defaultValue={0}>
              {DURATION_PRESETS.map(([m, label]) => (
                <option key={m} value={m}>
                  {label}
                </option>
              ))}
            </select>
            <span className="hint">Si la condition dure sans interruption</span>
          </label>
        )}
        {(kind === 'THRESHOLD' || kind === 'RATE') && (
          <label>
            Marge de retour
            <input
              name="hysteresis"
              inputMode="decimal"
              pattern="[0-9]+([.,][0-9]+)?"
              placeholder="0,5"
            />
            <span className="hint">
              Fin d’alerte seulement une fois revenu au-delà de cette marge
            </span>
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
        <label>
          Relancer sans prise en charge
          <select
            name="repeatMinutes"
            value={repeat}
            onChange={(e) => setRepeat(Number(e.target.value))}
          >
            {REPEAT_PRESETS.map(([m, label]) => (
              <option key={m} value={m}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {repeat > 0 && (
          <>
            <label>
              Nombre de relances
              <select name="maxRepeats" defaultValue={3}>
                {[1, 2, 3, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              SMS d’escalade
              <input name="escalateSmsTo" placeholder="+2290196000000" />
              <span className="hint">Prévenus aussi dès la première relance</span>
            </label>
          </>
        )}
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
