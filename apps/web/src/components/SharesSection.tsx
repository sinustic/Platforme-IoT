import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { formatAgo, formatDateTime, measurementLabel } from '../lib/format'
import { useOverview } from '../lib/queries'
import { shareUrl, type DashboardShare } from '../lib/shared'
import '../shared.css'

/**
 * Tableaux de bord partagés de l'espace : un lien à transmettre (mairie,
 * partenaire, public) qui s'ouvre sans compte, en lecture seule.
 */
export function SharesSection({ tenantId, isAdmin }: { tenantId: string; isAdmin: boolean }) {
  const [editing, setEditing] = useState<DashboardShare | 'new' | null>(null)
  const shares = useQuery({
    queryKey: ['shares', tenantId],
    queryFn: () => api<DashboardShare[]>(`/tenants/${tenantId}/shares`),
  })

  return (
    <section aria-labelledby="shares-title">
      <div className="history-head">
        <h2 id="shares-title">Tableaux de bord partagés</h2>
        {isAdmin && editing === null && (
          <button type="button" className="button" onClick={() => setEditing('new')}>
            Partager un tableau de bord
          </button>
        )}
      </div>
      <p className="muted small hooks-hint">
        Un lien en lecture seule, à transmettre à une mairie, un partenaire ou au public : il montre
        les objets choisis, leurs dernières valeurs, leurs courbes et, si vous le souhaitez, les
        alertes en cours. Aucun compte n’est nécessaire pour l’ouvrir ; seuls les objets choisis
        sont visibles.
      </p>
      {editing !== null && (
        <ShareForm
          tenantId={tenantId}
          share={editing === 'new' ? null : editing}
          onDone={() => setEditing(null)}
        />
      )}
      {shares.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : shares.isError ? (
        <p className="form-error">{shares.error.message}</p>
      ) : shares.data.length === 0 ? (
        editing === null && (
          <div className="empty">
            <h2>Aucun tableau partagé</h2>
            <p className="muted">
              {isAdmin
                ? 'Choisissez des objets à montrer : SinusIoT crée un lien que vous transmettez.'
                : 'Un administrateur de l’espace peut en créer.'}
            </p>
          </div>
        )
      ) : (
        <ul className="shares">
          {shares.data.map((s) => (
            <ShareItem
              key={s.id}
              share={s}
              isAdmin={isAdmin}
              onEdit={() => setEditing(s)}
              editing={editing !== null && editing !== 'new' && editing.id === s.id}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function ShareItem({
  share: s,
  isAdmin,
  onEdit,
  editing,
}: {
  share: DashboardShare
  isAdmin: boolean
  onEdit: () => void
  editing: boolean
}) {
  const client = useQueryClient()
  const [copied, setCopied] = useState(false)
  const [now] = useState(() => Date.now())
  const url = shareUrl(s.token)
  const expired = s.expiresAt !== null && new Date(s.expiresAt).getTime() <= now
  const refresh = () => void client.invalidateQueries({ queryKey: ['shares', s.tenantId] })
  const rotate = useMutation({
    mutationFn: () => api(`/shares/${s.id}/rotate-token`, { method: 'POST' }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api(`/shares/${s.id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  const error = [rotate, remove].find((m) => m.isError)?.error

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      window.prompt('Copiez le lien :', url)
    }
  }

  return (
    <li className={expired ? 'hook hook-off' : 'hook'}>
      <div className="hook-main">
        <strong>{s.title}</strong>
        <p className="small">
          {s.deviceIds.length === 1 ? '1 objet' : `${s.deviceIds.length} objets`}
          {s.measurements.length
            ? `, ${s.measurements.map(measurementLabel).join(', ')}`
            : ', toutes les mesures'}
          {s.showAlerts ? ', alertes en cours' : ', sans les alertes'}
        </p>
        <p className="small">
          {expired ? (
            <span className="share-expired">Lien expiré le {formatDateTime(s.expiresAt!)}</span>
          ) : s.expiresAt ? (
            <span className="muted">Valable jusqu’au {formatDateTime(s.expiresAt)}</span>
          ) : (
            <span className="muted">Sans date de fin</span>
          )}
          <span className="muted">
            {' · '}
            {s.viewCount === 0
              ? 'jamais ouvert'
              : `ouvert ${s.viewCount === 1 ? 'une fois' : `${s.viewCount} fois`}, la dernière ${formatAgo(s.lastViewedAt!)}`}
          </span>
        </p>
      </div>
      <div className="share-link">
        <code>{url}</code>
        <button type="button" className="button button-quiet" onClick={() => void copy()}>
          {copied ? 'Lien copié' : 'Copier le lien'}
        </button>
        <a href={url} target="_blank" rel="noreferrer" className="small">
          Ouvrir
        </a>
      </div>
      {copied && (
        <span className="visually-hidden" role="status">
          Lien copié
        </span>
      )}
      {isAdmin && (
        <div className="hook-actions">
          <button
            type="button"
            className="link"
            onClick={onEdit}
            disabled={editing}
            aria-expanded={editing}
          >
            Modifier
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              if (
                confirm(
                  'Créer un nouveau lien ? L’ancien cessera aussitôt de fonctionner : il faudra transmettre le nouveau.',
                )
              )
                rotate.mutate()
            }}
          >
            Nouveau lien
          </button>
          <button
            type="button"
            className="link link-danger"
            onClick={() => {
              if (confirm(`Arrêter le partage « ${s.title} » ? Le lien cessera de fonctionner.`))
                remove.mutate()
            }}
          >
            Arrêter le partage
          </button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error.message}
        </p>
      )}
    </li>
  )
}

/** Date AAAA-MM-JJ pour un champ date, depuis une date ISO. */
function toDateInput(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function ShareForm({
  tenantId,
  share,
  onDone,
}: {
  tenantId: string
  share: DashboardShare | null
  onDone: () => void
}) {
  const client = useQueryClient()
  const overview = useOverview(tenantId)
  const [deviceIds, setDeviceIds] = useState<string[]>(share?.deviceIds ?? [])
  const [measures, setMeasures] = useState<string[]>(share?.measurements ?? [])
  const [today] = useState(() => toDateInput(new Date().toISOString()))

  // Grandeurs connues des objets cochés (et celles déjà retenues).
  const names = useMemo(() => {
    const set = new Set(measures)
    for (const d of overview.data ?? [])
      if (deviceIds.includes(d.id)) Object.keys(d.latest).forEach((n) => set.add(n))
    return [...set].sort()
  }, [overview.data, deviceIds, measures])

  const save = useMutation({
    mutationFn: (body: object) =>
      share
        ? api<DashboardShare>(`/shares/${share.id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : api<DashboardShare>(`/tenants/${tenantId}/shares`, {
            method: 'POST',
            body: JSON.stringify(body),
          }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['shares', tenantId] })
      onDone()
    },
  })

  function toggle(list: string[], set: (v: string[]) => void, id: string, on: boolean) {
    set(on ? [...list, id] : list.filter((x) => x !== id))
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const until = String(f.get('expiresAt') ?? '')
    const description = String(f.get('description') ?? '').trim()
    save.mutate({
      title: f.get('title'),
      ...(description ? { description } : share ? { description: null } : {}),
      deviceIds,
      // Grandeurs absentes des objets retenus : ignorées.
      measurements: measures.filter((m) => names.includes(m)),
      showAlerts: f.get('showAlerts') === 'on',
      // Fin de journée, heure locale.
      ...(until
        ? { expiresAt: new Date(`${until}T23:59:59`).toISOString() }
        : share?.expiresAt
          ? { expiresAt: null }
          : {}),
    })
  }

  const devices = overview.data ?? []
  return (
    <form className="panel share-form" onSubmit={submit}>
      <h3 className="visually-hidden">{share ? 'Modifier le partage' : 'Nouveau partage'}</h3>
      <label>
        Titre affiché
        <input
          name="title"
          required
          minLength={2}
          maxLength={120}
          defaultValue={share?.title}
          placeholder="Niveau des cours d’eau de la commune"
        />
      </label>
      <label>
        <span>
          Texte d’accompagnement <span className="muted small">(facultatif)</span>
        </span>
        <textarea
          name="description"
          rows={2}
          maxLength={1000}
          defaultValue={share?.description ?? ''}
          placeholder="Relevés transmis à la mairie pour le suivi des crues."
        />
      </label>

      <fieldset>
        <legend>
          Objets montrés ({deviceIds.length})
          {devices.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() =>
                setDeviceIds(deviceIds.length === devices.length ? [] : devices.map((d) => d.id))
              }
            >
              {deviceIds.length === devices.length ? 'Tout décocher' : 'Tout cocher'}
            </button>
          )}
        </legend>
        {overview.isPending ? (
          <p className="muted small">Chargement des objets…</p>
        ) : devices.length === 0 ? (
          <p className="muted small">L’espace n’a encore aucun objet.</p>
        ) : (
          <div className="share-choices">
            {devices.map((d) => (
              <label key={d.id} className="radio">
                <input
                  type="checkbox"
                  checked={deviceIds.includes(d.id)}
                  onChange={(e) => toggle(deviceIds, setDeviceIds, d.id, e.target.checked)}
                />
                {d.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {names.length > 0 && (
        <fieldset>
          <legend>Mesures montrées</legend>
          <p className="muted small" style={{ margin: 0 }}>
            Aucune case cochée : toutes les mesures des objets choisis, y compris les futures.
          </p>
          <div className="share-choices">
            {names.map((n) => (
              <label key={n} className="radio">
                <input
                  type="checkbox"
                  checked={measures.includes(n)}
                  onChange={(e) => toggle(measures, setMeasures, n, e.target.checked)}
                />
                {measurementLabel(n)}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="share-row">
        <label className="radio">
          <input type="checkbox" name="showAlerts" defaultChecked={share?.showAlerts ?? true} />
          Montrer les alertes en cours de ces objets
        </label>
        <label>
          <span>
            Fin du partage <span className="muted small">(facultatif)</span>
          </span>
          <input
            type="date"
            name="expiresAt"
            min={today}
            defaultValue={toDateInput(share?.expiresAt ?? null)}
          />
        </label>
      </div>

      <div className="form-actions">
        <button className="button" type="submit" disabled={save.isPending || !deviceIds.length}>
          {share ? 'Enregistrer' : 'Créer le lien'}
        </button>
        <button type="button" className="button button-quiet" onClick={onDone}>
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
