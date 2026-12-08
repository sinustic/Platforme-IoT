import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { canAct, useSession } from '../lib/session'
import { useOverview, useTenantNetwork } from '../lib/queries'
import { formatAgo, formatDateTime } from '../lib/format'
import type { FuotaCampaign, FuotaDetail, FuotaProfile, FuotaStatus } from '../lib/types'

const STATUS_LABEL: Record<FuotaStatus, string> = {
  DRAFT: 'Préparée',
  RUNNING: 'En cours',
  DONE: 'Terminée',
  FAILED: 'Échouée',
  MISSING: 'Absente du serveur réseau',
}

const STATUS_ICON: Record<FuotaStatus, string> = {
  DRAFT: 'M6 4h12v16H6z',
  RUNNING: 'M4 12h3l2-5 4 10 2-5h5',
  DONE: 'M5 12l5 5 9-10',
  FAILED: 'M6 6l12 12M18 6L6 18',
  MISSING: 'M12 7v6m0 4h.01',
}

/** Étapes vues par objet, dans l'ordre où le serveur réseau les franchit. */
const STEPS = [
  'Groupe multicast',
  'Session de fragmentation',
  'Session multicast',
  'Bilan reçu',
] as const

const JOB_LABEL: Record<string, string> = {
  CREATE_MC_GROUP: 'Création du groupe multicast',
  ADD_DEVS_TO_MC_GROUP: 'Ajout des objets au groupe',
  ADD_GWS_TO_MC_GROUP: 'Ajout des passerelles au groupe',
  MC_GROUP_SETUP: 'Réglage du groupe dans les objets',
  FRAG_SESSION_SETUP: 'Ouverture de la session de fragmentation',
  MC_SESSION: 'Ouverture de la session multicast',
  ENQUEUE: 'Mise en file des fragments',
  FRAG_STATUS: 'Demande du bilan aux objets',
  COMPLETE: 'Clôture',
  DELETE_MC_GROUP: 'Suppression du groupe multicast',
}

function sizeText(bytes: number) {
  return bytes < 1024 ? `${bytes} o` : `${(bytes / 1024).toFixed(1).replace('.', ',')} Kio`
}

/** Mises à jour du micrologiciel par radio (FUOTA) des objets LoRaWAN de l'espace. */
export function FuotaPage() {
  const { tenant, role, me } = useSession()
  const tenantId = tenant!.id
  const isAdmin = me.isSuperAdmin || canAct(role, 'ADMIN')
  const network = useTenantNetwork(tenantId)
  const campaigns = useQuery({
    queryKey: ['fuota', tenantId],
    queryFn: () => api<FuotaCampaign[]>(`/tenants/${tenantId}/fuota`),
    enabled: network.data?.linked === true,
  })
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Mises à jour par radio</h1>
          <p className="muted">
            Envoyez un nouveau micrologiciel à un groupe d’objets LoRaWAN, sans les démonter. Le
            serveur réseau découpe le fichier en fragments et les diffuse à tous les objets en même
            temps.
          </p>
        </div>
        {isAdmin && network.data?.linked && !creating && (
          <button type="button" className="button" onClick={() => setCreating(true)}>
            Préparer une campagne
          </button>
        )}
      </header>

      {network.isPending ? (
        <div aria-busy="true" />
      ) : !network.data?.linked ? (
        <div className="empty">
          <p>
            L’espace n’est pas raccordé au réseau LoRaWAN. Le raccordement se fait dans{' '}
            <Link to="/espace">Espace</Link>, section Réseau LoRaWAN.
          </p>
        </div>
      ) : (
        <>
          {creating && (
            <CampaignForm
              tenantId={tenantId}
              onDone={(id) => {
                setCreating(false)
                if (id) setOpen(id)
              }}
            />
          )}
          {campaigns.isPending ? (
            <div aria-busy="true" />
          ) : campaigns.isError ? (
            <p className="form-error">{campaigns.error.message}</p>
          ) : campaigns.data.length === 0 ? (
            !creating && (
              <div className="empty">
                <p>Aucune campagne pour l’instant.</p>
                <p className="muted small">
                  Il faut des objets créés depuis SinusIoT avec un profil qui active la mise à jour
                  par radio, et le fichier du micrologiciel fourni par le fabricant.
                </p>
              </div>
            )
          ) : (
            <ul className="fuota-list">
              {campaigns.data.map((c) => (
                <li key={c.id} className="panel">
                  <button
                    type="button"
                    className="fuota-row"
                    aria-expanded={open === c.id}
                    onClick={() => setOpen(open === c.id ? null : c.id)}
                  >
                    <span className="fuota-name">{c.name}</span>
                    <span className="muted small">
                      {c.firmwareName}, {sizeText(c.firmwareSize)}, {c.deviceCount} objet
                      {c.deviceCount > 1 ? 's' : ''}
                    </span>
                    <span className="muted small">
                      {c.startedAt
                        ? `Lancée ${formatAgo(c.startedAt)}`
                        : `Préparée ${formatAgo(c.createdAt)}`}
                    </span>
                  </button>
                  {open === c.id && (
                    <CampaignDetail id={c.id} canManage={isAdmin} onRemoved={() => setOpen(null)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

function StatusBadge({ status }: { status: FuotaStatus }) {
  return (
    <span className={`state fuota-${status.toLowerCase()}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={STATUS_ICON[status]} />
      </svg>
      {STATUS_LABEL[status]}
    </span>
  )
}

function CampaignDetail({
  id,
  canManage,
  onRemoved,
}: {
  id: string
  canManage: boolean
  onRemoved: () => void
}) {
  const client = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const detail = useQuery({
    queryKey: ['fuota-detail', id],
    queryFn: () => api<FuotaDetail>(`/fuota/${id}`),
    // Le serveur réseau avance seul : on relit tant que la campagne tourne.
    refetchInterval: (q) => (q.state.data?.status === 'RUNNING' ? 10_000 : false),
  })
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['fuota-detail', id] })
    void client.invalidateQueries({ queryKey: ['fuota'] })
  }
  const start = useMutation({
    mutationFn: () => api(`/fuota/${id}/start`, { method: 'POST' }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api(`/fuota/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onRemoved()
      void client.invalidateQueries({ queryKey: ['fuota'] })
    },
  })

  if (detail.isPending) return <div className="fuota-detail" aria-busy="true" />
  if (detail.isError) return <p className="form-error small fuota-detail">{detail.error.message}</p>
  const d = detail.data
  const done = d.devices.filter((x) => x.completedAt && !x.error).length

  return (
    <div className="fuota-detail">
      <div className="fuota-summary">
        <StatusBadge status={d.status} />
        <span className="small">
          {d.status === 'DRAFT'
            ? 'Prête à partir : rien n’est envoyé avant le lancement.'
            : `${done} objet${done > 1 ? 's' : ''} sur ${d.devices.length} à jour.`}
        </span>
        {d.startedAt && (
          <span className="muted small">Lancée le {formatDateTime(d.startedAt)}</span>
        )}
        {d.completedAt && (
          <span className="muted small">Terminée le {formatDateTime(d.completedAt)}</span>
        )}
      </div>
      <p className="muted small">
        Groupe multicast en classe {d.multicastClass}, {d.redundancyPercent} % de fragments de
        redondance. Empreinte SHA-256 du fichier{' '}
        <code className="ident fuota-hash">{d.firmwareSha256}</code>
      </p>

      <h3 className="sub-title">Objets</h3>
      <div className="table-scroll">
        <table className="members fuota-devices">
          <thead>
            <tr>
              <th scope="col">Objet</th>
              <th scope="col">Avancement</th>
              <th scope="col">Résultat</th>
            </tr>
          </thead>
          <tbody>
            {d.devices.map((x) => (
              <tr key={x.devEui}>
                <td>
                  {x.deviceId ? <Link to={`/objets/${x.deviceId}`}>{x.name}</Link> : x.name}
                  <span className="ident muted small block">{x.devEui}</span>
                </td>
                <td>
                  <span className="steps" aria-hidden="true">
                    {STEPS.map((s, i) => (
                      <span key={s} className={i < x.steps ? 'step-done' : undefined} />
                    ))}
                  </span>
                  <span className="small">
                    {x.steps} sur 4
                    {x.steps > 0 && x.steps < 4 ? ` : ${STEPS[x.steps - 1].toLowerCase()}` : ''}
                  </span>
                </td>
                <td className="small">
                  {x.error ? (
                    <span className="form-error">{x.error}</span>
                  ) : x.completedAt ? (
                    'À jour'
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {d.jobs.length > 0 && (
        <details className="fuota-jobs">
          <summary>Étapes côté serveur réseau ({d.jobs.length})</summary>
          <ol className="plain-list">
            {d.jobs.map((j, i) => (
              <li key={`${j.job}-${i}`} className="small">
                <strong>{JOB_LABEL[j.job] ?? j.job}</strong>{' '}
                <span className="muted">
                  {j.completedAt
                    ? `faite ${formatAgo(j.completedAt)}`
                    : `en attente, essai ${j.attempts} sur ${j.maxRetries + 1}`}
                </span>
                {j.warning && <span className="block muted">{j.warning}</span>}
                {j.error && <span className="block form-error">{j.error}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}

      {canManage && (
        <div className="fuota-actions">
          {d.status === 'DRAFT' && (
            <button
              type="button"
              className="button"
              disabled={start.isPending}
              onClick={() => start.mutate()}
            >
              {start.isPending ? 'Lancement…' : 'Lancer la mise à jour'}
            </button>
          )}
          {confirm ? (
            <>
              <span className="small">
                {d.status === 'RUNNING'
                  ? 'La campagne sera arrêtée et supprimée du serveur réseau.'
                  : 'La campagne sera supprimée.'}
              </span>
              <button
                type="button"
                className="button button-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Supprimer la campagne
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setConfirm(false)}
              >
                Annuler
              </button>
            </>
          ) : (
            <button type="button" className="button button-quiet" onClick={() => setConfirm(true)}>
              Supprimer…
            </button>
          )}
        </div>
      )}
      {(start.isError || remove.isError) && (
        <p className="form-error small" role="alert">
          {(start.error ?? remove.error)?.message}
        </p>
      )}
    </div>
  )
}

function CampaignForm({
  tenantId,
  onDone,
}: {
  tenantId: string
  onDone: (createdId?: string) => void
}) {
  const client = useQueryClient()
  const profiles = useQuery({
    queryKey: ['fuota-profiles', tenantId],
    queryFn: () => api<FuotaProfile[]>(`/tenants/${tenantId}/fuota/profiles`),
  })
  const overview = useOverview(tenantId)
  const [profileId, setProfileId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const profile = profiles.data?.find((p) => p.id === (profileId || profiles.data?.[0]?.id))
  const eligible = useMemo(
    () =>
      (overview.data ?? []).filter(
        (d) => d.source === 'chirpstack' && d.networkManaged && d.networkProfileId === profile?.id,
      ),
    [overview.data, profile?.id],
  )
  const create = useMutation({
    mutationFn: (body: FormData) =>
      api<FuotaCampaign>(`/tenants/${tenantId}/fuota`, { method: 'POST', body }),
    onSuccess: (c) => {
      void client.invalidateQueries({ queryKey: ['fuota', tenantId] })
      onDone(c.id)
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    f.set('deviceProfileId', profile!.id)
    f.set('deviceIds', JSON.stringify([...selected]))
    create.mutate(f)
  }

  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  if (profiles.isPending) return <div className="panel" aria-busy="true" />
  if (profiles.isError) return <p className="form-error">{profiles.error.message}</p>
  if (profiles.data.length === 0)
    return (
      <div className="panel fuota-form">
        <p>
          Aucun profil d’objet de l’espace n’active la mise à jour par radio. L’opérateur de la
          plateforme doit en activer un dans le serveur réseau : paramètres de couche application
          TS004 (fragmentation) et TS005 (multicast).
        </p>
        <button type="button" className="button button-quiet" onClick={() => onDone()}>
          Fermer
        </button>
      </div>
    )

  return (
    <form className="panel fuota-form" onSubmit={submit}>
      <h2 className="sub-title">Nouvelle campagne</h2>
      <div className="fuota-fields">
        <label>
          Nom
          <input name="name" required maxLength={100} placeholder="Compteurs v1.4" />
        </label>
        <label>
          Profil d’objet
          <select
            value={profile?.id}
            onChange={(e) => {
              setProfileId(e.target.value)
              setSelected(new Set())
            }}
          >
            {profiles.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Micrologiciel
          <input name="firmware" type="file" required />
        </label>
        <label>
          Classe du groupe
          <select name="multicastClass" defaultValue="C">
            <option value="C" disabled={profile && !profile.supportsClassC}>
              C, écoute permanente
            </option>
            <option value="B" disabled={profile && !profile.supportsClassB}>
              B, écoute programmée
            </option>
          </select>
        </label>
        <label>
          Redondance (%)
          <input name="redundancyPercent" type="number" min={0} max={100} defaultValue={20} />
        </label>
      </div>
      <p className="form-note muted small">
        Le fichier fait 512 Kio au plus. La redondance ajoute des fragments pour compenser ceux que
        la radio perd ; 20 % suffit souvent, montez-la si les objets sont loin des passerelles.
      </p>

      <fieldset className="fuota-pick">
        <legend>
          Objets à mettre à jour{' '}
          <span className="muted small">
            ({selected.size} sur {eligible.length})
          </span>
        </legend>
        {overview.isPending ? (
          <p className="muted small">Chargement…</p>
        ) : eligible.length === 0 ? (
          <p className="muted small">
            Aucun objet de ce profil créé depuis SinusIoT. Seuls ces objets peuvent recevoir une
            mise à jour par radio.
          </p>
        ) : (
          <>
            <label className="switch">
              <input
                type="checkbox"
                checked={selected.size === eligible.length}
                onChange={(e) =>
                  setSelected(e.target.checked ? new Set(eligible.map((d) => d.id)) : new Set())
                }
              />
              Tous
            </label>
            <ul className="plain-list fuota-pick-list">
              {eligible.map((d) => (
                <li key={d.id}>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={selected.has(d.id)}
                      onChange={() => toggle(d.id)}
                    />
                    {d.name} <span className="ident muted small">{d.externalId}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </fieldset>

      {create.isError && (
        <p className="form-error small" role="alert">
          {create.error.message}
        </p>
      )}
      <div className="fuota-actions">
        <button type="submit" className="button" disabled={selected.size === 0 || create.isPending}>
          {create.isPending ? 'Préparation…' : 'Préparer la campagne'}
        </button>
        <button type="button" className="button button-quiet" onClick={() => onDone()}>
          Annuler
        </button>
      </div>
      <p className="muted small">
        La campagne est créée dans le serveur réseau sans partir : vous la lancez ensuite.
      </p>
    </form>
  )
}
