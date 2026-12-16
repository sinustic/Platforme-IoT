import { useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, download } from '../lib/api'
import { actorKind, auditLabel, outcome } from '../lib/audit'
import { durationLabel } from '../lib/retention'
import { formatAgo, formatDateTime } from '../lib/format'
import type {
  AuditPage,
  CreatedOAuthClient,
  OAuthClient,
  OAuthScope,
  RetentionCategory,
} from '../lib/security-types'
import { useSession } from '../lib/session'

const SCOPE_LABEL: Record<OAuthScope, string> = {
  read: 'lecture des données',
  ingest: 'envoi de mesures',
}

/** Sécurité et données de l'espace : applications OAuth2, conservation, export, journal d'audit. */
export function SecurityPage() {
  const { tenant } = useSession()
  const tenantId = tenant!.id
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Sécurité et données</h1>
          <p className="muted">
            Accès des applications tierces, durée de conservation, export et traçabilité de{' '}
            {tenant!.name}.
          </p>
        </div>
      </header>
      <OAuthClients tenantId={tenantId} />
      <Retention tenantId={tenantId} />
      <ExportSection tenantId={tenantId} slug={tenant!.slug} />
      <AuditLog tenantId={tenantId} />
    </div>
  )
}

function OAuthClients({ tenantId }: { tenantId: string }) {
  const client = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [created, setCreated] = useState<CreatedOAuthClient | null>(null)
  const clients = useQuery({
    queryKey: ['oauth-clients', tenantId],
    queryFn: () => api<OAuthClient[]>(`/tenants/${tenantId}/oauth-clients`),
  })
  const create = useMutation({
    mutationFn: (body: { name: string; scopes: OAuthScope[] }) =>
      api<CreatedOAuthClient>(`/tenants/${tenantId}/oauth-clients`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (c) => {
      setCreated(c)
      setAdding(false)
      void client.invalidateQueries({ queryKey: ['oauth-clients', tenantId] })
    },
  })
  const revoke = useMutation({
    mutationFn: (id: string) =>
      api(`/tenants/${tenantId}/oauth-clients/${id}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['oauth-clients', tenantId] }),
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    create.mutate({
      name: String(form.get('name')),
      scopes: form.getAll('scopes').map(String) as OAuthScope[],
    })
  }

  return (
    <section aria-labelledby="oauth-title">
      <div className="history-head">
        <h2 id="oauth-title">Applications tierces (OAuth2)</h2>
        {!adding && (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            Ajouter une application
          </button>
        )}
      </div>
      <p className="muted small hooks-hint">
        Une application (site d’un partenaire, tableau de bord, service d’un intégrateur) obtient un
        jeton d’accès d’une heure avec son identifiant et son secret, selon le standard OAuth 2.0 «
        client credentials ». Révoquer une application coupe aussitôt ses jetons.
      </p>
      {created && (
        <div className="panel secret" role="status">
          <p>
            Identifiants de <strong>{created.name}</strong>. Copiez le secret maintenant : il ne
            sera plus affiché.
          </p>
          <dl className="oauth-ident">
            <dt>client_id</dt>
            <dd>
              <code>{created.clientId}</code>
            </dd>
            <dt>client_secret</dt>
            <dd>
              <code>{created.clientSecret}</code>
            </dd>
            <dt>Adresse du jeton</dt>
            <dd>
              <code>{`${location.origin}${created.tokenUrl}`}</code>
            </dd>
          </dl>
          <button type="button" className="link" onClick={() => setCreated(null)}>
            J’ai copié le secret
          </button>
        </div>
      )}
      {adding && (
        <form className="panel hook-form" onSubmit={submit}>
          <label className="wide">
            Nom de l’application
            <input name="name" required minLength={1} maxLength={120} autoFocus />
          </label>
          <fieldset className="wide">
            <legend>Droits</legend>
            {(Object.keys(SCOPE_LABEL) as OAuthScope[]).map((s) => (
              <label key={s} className="radio">
                <input type="checkbox" name="scopes" value={s} defaultChecked={s === 'read'} />
                {SCOPE_LABEL[s]} (<code>{s}</code>)
              </label>
            ))}
          </fieldset>
          {create.isError && <p className="form-error small wide">{create.error.message}</p>}
          <div className="form-actions wide">
            <button type="submit" className="button" disabled={create.isPending}>
              Créer
            </button>
            <button type="button" className="button button-quiet" onClick={() => setAdding(false)}>
              Annuler
            </button>
          </div>
        </form>
      )}
      {clients.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : clients.isError ? (
        <p className="form-error">{clients.error.message}</p>
      ) : clients.data.length === 0 ? (
        <p className="muted">Aucune application.</p>
      ) : (
        <div className="table-scroll">
          <table className="members">
            <thead>
              <tr>
                <th scope="col">Application</th>
                <th scope="col">Identifiant</th>
                <th scope="col">Droits</th>
                <th scope="col">Dernier jeton</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {clients.data.map((c) => (
                <tr key={c.id} className={c.revokedAt ? 'row-disabled' : undefined}>
                  <td>{c.name}</td>
                  <td>
                    <code>{c.clientId}</code>
                  </td>
                  <td>{c.scopes.map((s) => SCOPE_LABEL[s]).join(', ')}</td>
                  <td>{c.lastUsedAt ? formatAgo(c.lastUsedAt) : 'jamais'}</td>
                  <td className="row-actions">
                    {c.revokedAt ? (
                      <span className="muted small">révoquée</span>
                    ) : (
                      <button
                        type="button"
                        className="link link-danger"
                        onClick={() => {
                          if (confirm(`Révoquer ${c.name} ? Ses jetons cesseront de fonctionner.`))
                            revoke.mutate(c.id)
                        }}
                      >
                        Révoquer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Retention({ tenantId }: { tenantId: string }) {
  const client = useQueryClient()
  const retention = useQuery({
    queryKey: ['retention', tenantId],
    queryFn: () => api<RetentionCategory[]>(`/tenants/${tenantId}/retention`),
  })
  const save = useMutation({
    mutationFn: (patch: Record<string, number | null>) =>
      api<RetentionCategory[]>(`/tenants/${tenantId}/retention`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    onSuccess: (data) => client.setQueryData(['retention', tenantId], data),
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const patch: Record<string, number | null> = {}
    for (const c of retention.data ?? []) {
      if (!c.editable) continue
      const days = Number(form.get(c.category))
      if (days !== c.days) patch[c.category] = days === c.defaultDays ? null : days
    }
    if (Object.keys(patch).length) save.mutate(patch)
  }

  return (
    <section aria-labelledby="retention-title">
      <h2 id="retention-title">Conservation des données</h2>
      <p className="muted small hooks-hint">
        Au-delà de ces durées, les données sont supprimées chaque nuit. Les exports déjà téléchargés
        ne sont pas concernés.
      </p>
      {retention.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : retention.isError ? (
        <p className="form-error">{retention.error.message}</p>
      ) : (
        <form onSubmit={submit} key={retention.dataUpdatedAt}>
          <div className="table-scroll">
            <table className="members retention">
              <thead>
                <tr>
                  <th scope="col">Données</th>
                  <th scope="col">Conservées</th>
                  <th scope="col">Par défaut</th>
                </tr>
              </thead>
              <tbody>
                {retention.data.map((c) => (
                  <tr key={c.category}>
                    <td>
                      <strong>{c.label}</strong>
                      <div className="muted small">{c.description}</div>
                    </td>
                    <td>
                      {c.editable ? (
                        <label className="days-input">
                          <input
                            type="number"
                            name={c.category}
                            min={c.min}
                            max={c.max}
                            defaultValue={c.days}
                            aria-label={`${c.label}, en jours`}
                          />
                          jours
                        </label>
                      ) : (
                        <span>{durationLabel(c.days)}</span>
                      )}
                      {c.custom && <div className="muted small">réglage de l’espace</div>}
                    </td>
                    <td className="muted">
                      {durationLabel(c.defaultDays)}
                      {c.editable && (
                        <div className="small">
                          de {c.min} à {c.max} j
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {save.isError && <p className="form-error small">{save.error.message}</p>}
          <div className="form-actions">
            <button type="submit" className="button" disabled={save.isPending}>
              Enregistrer les durées
            </button>
            {save.isSuccess && <span className="muted small">Enregistré.</span>}
          </div>
        </form>
      )}
    </section>
  )
}

function ExportSection({ tenantId, slug }: { tenantId: string; slug: string }) {
  const [uplinks, setUplinks] = useState(false)
  const [state, setState] = useState<'idle' | 'pending' | string>('idle')
  async function run() {
    setState('pending')
    try {
      await download(
        `/tenants/${tenantId}/export.json${uplinks ? '?uplinks=true' : ''}`,
        `sinusiot-${slug}.json`,
      )
      setState('idle')
    } catch (e) {
      setState(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <section aria-labelledby="export-json-title">
      <h2 id="export-json-title">Export complet de l’espace</h2>
      <div className="panel">
        <p>
          Un fichier JSON avec tout l’espace : réglages, membres, objets, règles et historique
          d’alertes, intégrations, journal d’audit et mesures. Les mots de passe, clés et secrets
          n’y figurent pas.
        </p>
        <label className="radio">
          <input type="checkbox" checked={uplinks} onChange={(e) => setUplinks(e.target.checked)} />
          Inclure les trames reçues (fichier beaucoup plus gros)
        </label>
        <div className="form-actions">
          <button type="button" className="button" onClick={run} disabled={state === 'pending'}>
            {state === 'pending' ? 'Préparation…' : 'Télécharger le JSON'}
          </button>
        </div>
        {state !== 'idle' && state !== 'pending' && <p className="form-error small">{state}</p>}
      </div>
    </section>
  )
}

function AuditLog({ tenantId }: { tenantId: string }) {
  const [filter, setFilter] = useState('')
  const log = useInfiniteQuery({
    queryKey: ['audit', tenantId, filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '25' })
      if (pageParam) q.set('before', pageParam)
      if (filter) q.set('action', filter)
      return api<AuditPage>(`/tenants/${tenantId}/audit?${q}`)
    },
    getNextPageParam: (last) => last.next,
  })
  const items = log.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <section aria-labelledby="audit-title">
      <div className="history-head">
        <h2 id="audit-title">Journal d’audit</h2>
        <label className="audit-filter">
          <span className="visually-hidden">Filtrer</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Toutes les actions</option>
            <option value="members">Membres</option>
            <option value="api-keys">Clés API</option>
            <option value="oauth">Applications OAuth2</option>
            <option value="devices">Objets</option>
            <option value="alert">Alertes</option>
            <option value="webhooks">Webhooks</option>
            <option value="retention">Conservation</option>
            <option value="export">Exports</option>
          </select>
        </label>
      </div>
      <p className="muted small hooks-hint">
        Chaque modification faite dans l’espace, par une personne ou une application, réussie ou
        refusée. Conservé {log.data?.pages[0]?.retentionDays === 365 ? '12 mois' : 'un an'}.
      </p>
      {log.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : log.isError ? (
        <p className="form-error">{log.error.message}</p>
      ) : items.length === 0 ? (
        <p className="muted">Aucune entrée.</p>
      ) : (
        <>
          <div className="table-scroll">
            <table className="members audit">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Par</th>
                  <th scope="col">Action</th>
                  <th scope="col">Résultat</th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => {
                  const o = outcome(e.status)
                  return (
                    <tr key={e.id}>
                      <td className="nowrap">{formatDateTime(e.at)}</td>
                      <td>
                        {e.actorLabel ?? '—'}
                        <div className="muted small">
                          {actorKind(e.actorType)}
                          {e.ip ? ` · ${e.ip}` : ''}
                        </div>
                      </td>
                      <td>
                        {auditLabel(e.action)}
                        <Details entry={e} />
                      </td>
                      <td className={`audit-${o.tone}`}>{o.label}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {log.hasNextPage && (
            <div className="form-actions">
              <button
                type="button"
                className="button button-quiet"
                onClick={() => void log.fetchNextPage()}
                disabled={log.isFetchingNextPage}
              >
                Entrées plus anciennes
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Details({ entry }: { entry: AuditPage['items'][number] }) {
  const body = entry.details?.body
  const parts = body
    ? Object.entries(body)
        .filter(([, v]) => v !== null && typeof v !== 'object')
        .slice(0, 3)
        .map(([k, v]) => `${k} : ${String(v)}`)
    : []
  if (!parts.length && !entry.details?.scope) return null
  return (
    <div className="muted small">
      {parts.join(' · ')}
      {typeof entry.details?.scope === 'string' && `droits : ${entry.details.scope}`}
    </div>
  )
}
