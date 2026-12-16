import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExportCsv } from '../components/ExportCsv'
import { SharesSection } from '../components/SharesSection'
import { api } from '../lib/api'
import { formatAgo, formatDateTime } from '../lib/format'
import { canAct, useSession } from '../lib/session'
import type { DeviceOverview, Webhook, WebhookDelivery, WebhookEvent } from '../lib/types'

const EVENT_LABEL: Record<WebhookEvent, string> = {
  measurement: 'mesures',
  alert: 'alertes',
}

const DELIVERY_LABEL: Record<WebhookDelivery['status'], string> = {
  PENDING: 'En attente',
  SUCCEEDED: 'Reçu',
  FAILED: 'Abandonné',
}

export function IntegrationsPage() {
  const { tenant, role } = useSession()
  const tenantId = tenant!.id
  const isAdmin = canAct(role, 'ADMIN')
  const [adding, setAdding] = useState(false)
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null)
  const hooks = useQuery({
    queryKey: ['webhooks', tenantId],
    queryFn: () => api<Webhook[]>(`/tenants/${tenantId}/webhooks`),
    enabled: canAct(role, 'OPERATOR'),
  })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Intégrations</h1>
          <p className="muted">
            Envoyez les données de l’espace vers vos sites et applications, ou téléchargez-les.
          </p>
        </div>
      </header>

      <section aria-labelledby="hooks-title">
        <div className="history-head">
          <h2 id="hooks-title">Webhooks</h2>
          {isAdmin && !adding && (
            <button type="button" className="button" onClick={() => setAdding(true)}>
              Ajouter un webhook
            </button>
          )}
        </div>
        <p className="muted small hooks-hint">
          À chaque mesure ou alerte, SinusIoT envoie un POST JSON signé à l’adresse indiquée, en
          quelques secondes. En cas d’échec, l’envoi est retenté pendant 7 heures.
        </p>
        {secret && (
          <div className="panel secret" role="status">
            <p>
              Secret de signature de <strong>{secret.name}</strong>. Copiez-le maintenant : il ne
              sera plus affiché.
            </p>
            <code>{secret.value}</code>
            <button type="button" className="link" onClick={() => setSecret(null)}>
              J’ai copié le secret
            </button>
          </div>
        )}
        {adding && (
          <WebhookForm
            tenantId={tenantId}
            onDone={(created) => {
              setAdding(false)
              if (created) setSecret(created)
            }}
          />
        )}
        {hooks.isPending ? (
          <p className="muted" aria-busy="true">
            Chargement…
          </p>
        ) : hooks.isError ? (
          <p className="form-error">{hooks.error.message}</p>
        ) : hooks.data.length === 0 ? (
          <div className="empty">
            <h2>Aucun webhook</h2>
            <p className="muted">
              {isAdmin
                ? 'Ajoutez l’adresse de votre site ou de votre application pour y recevoir les mesures en temps réel.'
                : 'Un administrateur de l’espace peut en ajouter.'}
            </p>
          </div>
        ) : (
          <ul className="hooks">
            {hooks.data.map((h) => (
              <WebhookItem key={h.id} hook={h} isAdmin={isAdmin} onSecret={setSecret} />
            ))}
          </ul>
        )}
      </section>

      <SharesSection tenantId={tenantId} isAdmin={isAdmin} />

      <section aria-labelledby="export-all-title">
        <h2 id="export-all-title">Export de toutes les mesures</h2>
        <ExportCsv
          path={`/tenants/${tenantId}/measurements/export.csv`}
          label="Télécharger le CSV de l’espace"
        />
      </section>

      <section aria-labelledby="api-title">
        <h2 id="api-title">API</h2>
        <div className="panel">
          <p>
            L’API REST donne accès aux objets, mesures et alertes de l’espace. Une application
            s’identifie avec une clé API (en-tête <code>X-API-Key</code>) délivrée par un
            administrateur.
          </p>
          <p>
            Un serveur réseau LoRaWAN autre que celui de la plateforme (serveur de TP, TTN,
            passerelle autonome) envoie ses trames à <code>POST /api/v1/ingest/lorawan</code>, ou en
            MQTT sur le topic de l’espace, au format standard décrit dans la documentation. Ses
            objets se déclarent avec le réseau « LoRaWAN (autre serveur réseau) ».
          </p>
          <p>
            <a href="/api/docs" target="_blank" rel="noreferrer">
              Ouvrir la documentation de l’API
            </a>
          </p>
        </div>
      </section>
    </div>
  )
}

function WebhookForm({
  tenantId,
  onDone,
}: {
  tenantId: string
  onDone: (created: { name: string; value: string } | null) => void
}) {
  const client = useQueryClient()
  const devices = useQuery({
    queryKey: ['overview', tenantId],
    queryFn: () => api<DeviceOverview[]>(`/tenants/${tenantId}/devices/overview`),
  })
  const create = useMutation({
    mutationFn: (body: object) =>
      api<Webhook & { secret: string }>(`/tenants/${tenantId}/webhooks`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (h) => {
      void client.invalidateQueries({ queryKey: ['webhooks', tenantId] })
      onDone({ name: h.name, value: h.secret })
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const deviceId = String(f.get('deviceId'))
    create.mutate({
      name: f.get('name'),
      url: f.get('url'),
      events: f.getAll('events'),
      ...(deviceId ? { deviceId } : {}),
    })
  }

  return (
    <form className="panel hook-form" onSubmit={submit}>
      <label>
        Nom
        <input name="name" required minLength={2} maxLength={120} placeholder="Site de la mairie" />
      </label>
      <label className="wide">
        Adresse
        <input name="url" type="url" required placeholder="https://exemple.bj/sinusiot" />
      </label>
      <fieldset>
        <legend>Envoyer</legend>
        {(Object.keys(EVENT_LABEL) as WebhookEvent[]).map((ev) => (
          <label key={ev} className="radio">
            <input type="checkbox" name="events" value={ev} defaultChecked={ev === 'measurement'} />
            {ev === 'measurement' ? 'chaque mesure reçue' : 'l’ouverture et la fin des alertes'}
          </label>
        ))}
      </fieldset>
      <label>
        Objets
        <select name="deviceId" defaultValue="">
          <option value="">Tous les objets de l’espace</option>
          {devices.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <div className="form-actions">
        <button className="button" type="submit" disabled={create.isPending}>
          Créer le webhook
        </button>
        <button type="button" className="button button-quiet" onClick={() => onDone(null)}>
          Annuler
        </button>
      </div>
      {create.isError && (
        <p className="form-error" role="alert">
          {create.error.message}
        </p>
      )}
    </form>
  )
}

function WebhookItem({
  hook: h,
  isAdmin,
  onSecret,
}: {
  hook: Webhook
  isAdmin: boolean
  onSecret: (s: { name: string; value: string }) => void
}) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['webhooks', h.tenantId] })
    void client.invalidateQueries({ queryKey: ['deliveries', h.id] })
  }
  const deliveries = useQuery({
    queryKey: ['deliveries', h.id],
    queryFn: () => api<WebhookDelivery[]>(`/webhooks/${h.id}/deliveries`),
    enabled: open,
    refetchInterval: open ? 5_000 : false,
  })
  const test = useMutation({
    mutationFn: () => api(`/webhooks/${h.id}/test`, { method: 'POST' }),
    onSuccess: () => {
      setOpen(true)
      refresh()
    },
  })
  const toggle = useMutation({
    mutationFn: () =>
      api(`/webhooks/${h.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !h.enabled }) }),
    onSuccess: refresh,
  })
  const rotate = useMutation({
    mutationFn: () =>
      api<{ secret: string }>(`/webhooks/${h.id}/rotate-secret`, { method: 'POST' }),
    onSuccess: (r) => onSecret({ name: h.name, value: r.secret }),
  })
  const remove = useMutation({
    mutationFn: () => api(`/webhooks/${h.id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  const retry = useMutation({
    mutationFn: (id: string) => api(`/webhooks/${h.id}/deliveries/${id}/retry`, { method: 'POST' }),
    onSuccess: refresh,
  })
  const error = [test, toggle, rotate, remove, retry].find((m) => m.isError)?.error

  return (
    <li className={h.enabled ? 'hook' : 'hook hook-off'}>
      <div className="hook-main">
        <div>
          <strong>{h.name}</strong>
          <span className="ident">{h.url}</span>
        </div>
        <p className="small">
          {h.events.length === 2
            ? 'Mesures et alertes'
            : h.events[0] === 'measurement'
              ? 'Mesures'
              : 'Alertes'}
          {h.device ? `, objet ${h.device.name}` : ', tous les objets'}
        </p>
        <p className="small">
          {!h.enabled ? (
            <span className="hook-state-off">
              Désactivé{h.disabledReason ? ` : ${h.disabledReason}` : ''}
            </span>
          ) : h.lastFailureAt && (!h.lastSuccessAt || h.lastFailureAt > h.lastSuccessAt) ? (
            <span className="hook-state-warn">
              Dernier envoi abandonné {formatAgo(h.lastFailureAt)}
            </span>
          ) : h.lastSuccessAt ? (
            <span className="muted">Dernier envoi reçu {formatAgo(h.lastSuccessAt)}</span>
          ) : (
            <span className="muted">Aucun envoi pour l’instant</span>
          )}
        </p>
      </div>
      <div className="hook-actions">
        <button
          type="button"
          className="link"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          {open ? 'Masquer les envois' : 'Voir les envois'}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => test.mutate()}
          disabled={test.isPending}
        >
          Envoyer un test
        </button>
        {isAdmin && (
          <>
            <button type="button" className="link" onClick={() => toggle.mutate()}>
              {h.enabled ? 'Désactiver' : 'Réactiver'}
            </button>
            <button type="button" className="link" onClick={() => rotate.mutate()}>
              Nouveau secret
            </button>
            <button
              type="button"
              className="link link-danger"
              onClick={() => {
                if (confirm(`Supprimer le webhook « ${h.name} » ?`)) remove.mutate()
              }}
            >
              Supprimer
            </button>
          </>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error.message}
        </p>
      )}
      {open && (
        <div className="table-wrap deliveries">
          {deliveries.data?.length ? (
            <table>
              <thead>
                <tr>
                  <th scope="col">Créé</th>
                  <th scope="col">Événement</th>
                  <th scope="col">Résultat</th>
                  <th scope="col">Tentatives</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {deliveries.data.map((d) => (
                  <tr key={d.id}>
                    <td>{formatDateTime(d.createdAt)}</td>
                    <td>
                      <code>{d.event}</code>
                    </td>
                    <td className={`delivery-${d.status.toLowerCase()}`}>
                      {DELIVERY_LABEL[d.status]}
                      {d.lastStatusCode ? ` (HTTP ${d.lastStatusCode})` : ''}
                      {d.status !== 'SUCCEEDED' && d.lastError && (
                        <span className="muted small"> {d.lastError}</span>
                      )}
                      {d.status === 'PENDING' && d.attempts > 0 && (
                        <span className="muted small">
                          , nouvel essai {formatAgo(d.nextAttemptAt)}
                        </span>
                      )}
                    </td>
                    <td>{d.attempts}</td>
                    <td>
                      {d.status !== 'SUCCEEDED' && (
                        <button type="button" className="link" onClick={() => retry.mutate(d.id)}>
                          Relancer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted pad">Aucun envoi pour l’instant.</p>
          )}
        </div>
      )}
    </li>
  )
}
