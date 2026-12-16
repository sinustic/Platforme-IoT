import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { canAct, useSession } from '../lib/session'
import { useDeviceProfiles, useTenantNetwork } from '../lib/queries'
import { formatAgo } from '../lib/format'
import { ProfileTable } from './NetworkServersPage'
import type {
  Member,
  LorawanImportResult,
  LorawanReconciliation,
  NetworkServer,
  SmsSettings,
  Subtenant,
  TenantDetail,
  TenantRole,
} from '../lib/types'

const ROLE_LABEL: Record<TenantRole, string> = {
  ADMIN: 'Administrateur',
  OPERATOR: 'Opérateur',
  VIEWER: 'Lecteur',
}

const ROLE_HINT: Record<TenantRole, string> = {
  ADMIN: 'gère l’espace, ses membres et ses réglages',
  OPERATOR: 'ajoute des objets, des alertes et des webhooks',
  VIEWER: 'consulte les données',
}

/** Réglages de l'espace : membres, sous-espaces et SMS. Réservé aux administrateurs. */
export function SpacePage() {
  const { tenant } = useSession()
  const tenantId = tenant!.id
  const detail = useQuery({
    queryKey: ['tenant', tenantId],
    queryFn: () => api<TenantDetail>(`/tenants/${tenantId}`),
  })

  if (detail.isPending) return <div className="page" aria-busy="true" />
  if (detail.isError)
    return (
      <div className="page">
        <p className="form-error">{detail.error.message}</p>
      </div>
    )
  const t = detail.data

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t.name}</h1>
          <p className="muted">
            {t.parent ? <>Sous-espace de {t.parent.name}. </> : null}
            {quotaText(t._count.devices, t.maxDevices, 'objet', 'objets')}
            {!t.parent && t.maxSubtenants !== null && (
              <>
                , {quotaText(t._count.subtenants, t.maxSubtenants, 'sous-espace', 'sous-espaces')}
              </>
            )}
            .
          </p>
          {!t.parent && (
            <p className="small">
              <Link to="/espace/usage">Offre et usage</Link>
              <span className="muted"> : objets facturés et montant du mois.</span>
            </p>
          )}
        </div>
      </header>
      <Members tenant={t} />
      {!t.parent && <Subtenants tenant={t} />}
      <LorawanNetwork tenant={t} />
      <Sms tenantId={t.id} />
      <section aria-labelledby="commands-title">
        <h2 id="commands-title">Ordres aux objets</h2>
        <p className="small">
          <Link to="/espace/ordres">Modèles d’ordres</Link>
          <span className="muted">
            {' '}
            : les ordres que les opérateurs envoient aux objets d’un clic.
          </span>
        </p>
      </section>
    </div>
  )
}

function quotaText(used: number, max: number | null, one: string, many: string) {
  const unit = used === 1 ? one : many
  return max === null ? `${used} ${unit}` : `${used} ${unit} sur ${max} autorisés`
}

// --- Membres ---

function Members({ tenant }: { tenant: TenantDetail }) {
  const client = useQueryClient()
  const { me } = useSession()
  const [adding, setAdding] = useState(false)
  const key = ['members', tenant.id]
  const members = useQuery({
    queryKey: key,
    queryFn: () => api<Member[]>(`/tenants/${tenant.id}/members`),
  })
  const remove = useMutation({
    mutationFn: (userId: string) =>
      api(`/tenants/${tenant.id}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  })

  return (
    <section aria-labelledby="members-title">
      <div className="history-head">
        <h2 id="members-title">Membres</h2>
        {!adding && (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            Ajouter un membre
          </button>
        )}
      </div>
      {tenant.parent && (
        <p className="muted small hooks-hint">
          Les administrateurs de {tenant.parent.name} ont aussi accès à ce sous-espace, avec le même
          rôle.
        </p>
      )}
      {adding && <MemberForm tenantId={tenant.id} onDone={() => setAdding(false)} />}
      {members.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : members.isError ? (
        <p className="form-error">{members.error.message}</p>
      ) : members.data.length === 0 ? (
        <p className="muted">Aucun membre direct.</p>
      ) : (
        <table className="members">
          <thead>
            <tr>
              <th scope="col">Nom</th>
              <th scope="col">E-mail</th>
              <th scope="col">Rôle</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.data.map((m) => (
              <tr key={m.userId}>
                <td>{m.name}</td>
                <td className="member-email">{m.email}</td>
                <td>{ROLE_LABEL[m.role]}</td>
                <td className="row-actions">
                  {m.userId !== me.id && (
                    <button
                      type="button"
                      className="link link-danger"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(m.userId)}
                    >
                      Retirer<span className="visually-hidden"> {m.name}</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {remove.isError && (
        <p className="form-error" role="alert">
          {remove.error.message}
        </p>
      )}
    </section>
  )
}

function MemberForm({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const client = useQueryClient()
  const add = useMutation({
    mutationFn: (body: object) =>
      api(`/tenants/${tenantId}/members`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['members', tenantId] })
      onDone()
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = String(f.get('name') ?? '')
    const password = String(f.get('password') ?? '')
    add.mutate({
      email: f.get('email'),
      role: f.get('role'),
      ...(name ? { name } : {}),
      ...(password ? { password } : {}),
    })
  }

  return (
    <form className="panel hook-form" onSubmit={submit}>
      <label className="wide">
        E-mail
        <input name="email" type="email" required placeholder="prenom.nom@exemple.bj" />
      </label>
      <label>
        Rôle
        <select name="role" defaultValue="VIEWER">
          {(Object.keys(ROLE_LABEL) as TenantRole[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]} : {ROLE_HINT[r]}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small form-note">
        Pour une personne qui n’a pas encore de compte, indiquez aussi son nom et un mot de passe
        provisoire à lui transmettre.
      </p>
      <label>
        Nom
        <input name="name" minLength={2} maxLength={120} autoComplete="off" />
      </label>
      <label>
        Mot de passe provisoire
        <input name="password" type="password" minLength={10} autoComplete="new-password" />
      </label>
      <div className="form-actions">
        <button className="button" type="submit" disabled={add.isPending}>
          Ajouter le membre
        </button>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Annuler
        </button>
      </div>
      {add.isError && (
        <p className="form-error" role="alert">
          {add.error.message}
        </p>
      )}
    </form>
  )
}

// --- Sous-espaces ---

function Subtenants({ tenant }: { tenant: TenantDetail }) {
  const client = useQueryClient()
  const { selectTenant } = useSession()
  const [adding, setAdding] = useState(false)
  const key = ['subtenants', tenant.id]
  const subs = useQuery({
    queryKey: key,
    queryFn: () => api<Subtenant[]>(`/tenants/${tenant.id}/subtenants`),
  })
  const refresh = () => {
    void client.invalidateQueries({ queryKey: key })
    void client.invalidateQueries({ queryKey: ['tenant', tenant.id] })
    void client.invalidateQueries({ queryKey: ['tenants'] })
    void client.invalidateQueries({ queryKey: ['me'] })
  }
  const remove = useMutation({
    mutationFn: (id: string) => api(`/tenants/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  const full = tenant.maxSubtenants !== null && tenant._count.subtenants >= tenant.maxSubtenants

  return (
    <section aria-labelledby="subs-title">
      <div className="history-head">
        <h2 id="subs-title">Sous-espaces</h2>
        {!adding && !full && (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            Créer un sous-espace
          </button>
        )}
      </div>
      <p className="muted small hooks-hint">
        Un sous-espace a ses propres objets et membres, par exemple un par cours ou par service. Ses
        objets comptent dans le quota de l’espace, et ses SMS dans son forfait.
      </p>
      {full && (
        <p className="muted small">
          Le nombre maximal de sous-espaces est atteint ({tenant.maxSubtenants}). Contactez
          l’opérateur de la plateforme pour l’augmenter.
        </p>
      )}
      {adding && (
        <SubtenantForm
          tenant={tenant}
          onDone={(created) => {
            setAdding(false)
            if (created) refresh()
          }}
        />
      )}
      {subs.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : subs.isError ? (
        <p className="form-error">{subs.error.message}</p>
      ) : subs.data.length === 0 ? (
        <p className="muted">Aucun sous-espace pour l’instant.</p>
      ) : (
        <ul className="hooks">
          {subs.data.map((s) => (
            <li key={s.id} className="hook sub">
              <div className="hook-main">
                <strong>{s.name}</strong>
                <p className="muted small">
                  {quotaText(s._count.devices, s.maxDevices, 'objet', 'objets')},{' '}
                  {s._count.memberships} {s._count.memberships === 1 ? 'membre' : 'membres'}
                </p>
              </div>
              <div className="hook-actions">
                <button type="button" className="link" onClick={() => selectTenant(s.id)}>
                  Ouvrir<span className="visually-hidden"> {s.name}</span>
                </button>
                <QuotaEditor sub={s} onSaved={refresh} />
                {s._count.devices === 0 && (
                  <button
                    type="button"
                    className="link link-danger"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(s.id)}
                  >
                    Supprimer<span className="visually-hidden"> {s.name}</span>
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {remove.isError && (
        <p className="form-error" role="alert">
          {remove.error.message}
        </p>
      )}
    </section>
  )
}

function SubtenantForm({
  tenant,
  onDone,
}: {
  tenant: TenantDetail
  onDone: (created: boolean) => void
}) {
  const [slug, setSlug] = useState('')
  const create = useMutation({
    mutationFn: (body: object) =>
      api(`/tenants/${tenant.id}/subtenants`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => onDone(true),
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const max = String(f.get('maxDevices') ?? '')
    create.mutate({
      name: f.get('name'),
      slug,
      ...(max ? { maxDevices: Number(max) } : {}),
    })
  }

  return (
    <form className="panel hook-form" onSubmit={submit}>
      <label className="wide">
        Nom
        <input
          name="name"
          required
          minLength={2}
          maxLength={120}
          placeholder="Cours IoT, licence 3"
          onChange={(e) => setSlug(slugify(e.target.value))}
        />
      </label>
      <label>
        Identifiant court
        <input
          name="slug"
          required
          minLength={2}
          maxLength={40}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          aria-describedby="slug-hint"
        />
        <span id="slug-hint" className="hint">
          {tenant.slug}-{slug || '…'}
        </span>
      </label>
      <label>
        Objets autorisés
        <input name="maxDevices" type="number" min={0} placeholder="Sans limite propre" />
      </label>
      <div className="form-actions">
        <button className="button" type="submit" disabled={create.isPending}>
          Créer le sous-espace
        </button>
        <button type="button" className="button button-quiet" onClick={() => onDone(false)}>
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

function slugify(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

function QuotaEditor({ sub, onSaved }: { sub: Subtenant; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const save = useMutation({
    mutationFn: (maxDevices: number | null) =>
      api(`/tenants/${sub.id}`, { method: 'PATCH', body: JSON.stringify({ maxDevices }) }),
    onSuccess: () => {
      setOpen(false)
      onSaved()
    },
  })
  if (!open)
    return (
      <button type="button" className="link" onClick={() => setOpen(true)}>
        Modifier le quota<span className="visually-hidden"> de {sub.name}</span>
      </button>
    )
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault()
        const v = String(new FormData(e.currentTarget).get('max') ?? '')
        save.mutate(v === '' ? null : Number(v))
      }}
    >
      <label>
        <span className="visually-hidden">Objets autorisés pour {sub.name}</span>
        <input
          name="max"
          type="number"
          min={0}
          defaultValue={sub.maxDevices ?? ''}
          placeholder="Sans limite"
          autoFocus
        />
      </label>
      <button type="submit" className="link" disabled={save.isPending}>
        Enregistrer
      </button>
      <button type="button" className="link" onClick={() => setOpen(false)}>
        Annuler
      </button>
      {save.isError && <span className="form-error">{save.error.message}</span>}
    </form>
  )
}

// --- SMS ---

function Sms({ tenantId }: { tenantId: string }) {
  const [editing, setEditing] = useState(false)
  const settings = useQuery({
    queryKey: ['sms', tenantId],
    queryFn: () => api<SmsSettings>(`/tenants/${tenantId}/sms`),
  })

  return (
    <section aria-labelledby="sms-title">
      <div className="history-head">
        <h2 id="sms-title">SMS d’alerte</h2>
        {settings.data && !settings.data.inherited && !editing && (
          <button type="button" className="button" onClick={() => setEditing(true)}>
            Modifier
          </button>
        )}
      </div>
      {settings.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : settings.isError ? (
        <p className="form-error">{settings.error.message}</p>
      ) : editing ? (
        <SmsForm settings={settings.data} onDone={() => setEditing(false)} />
      ) : (
        <SmsSummary settings={settings.data} />
      )}
    </section>
  )
}

function SmsSummary({ settings: s }: { settings: SmsSettings }) {
  const test = useMutation({
    mutationFn: (to: string) =>
      api<{ ok: boolean; route?: string; error?: string }>(`/tenants/${s.tenantId}/sms/test`, {
        method: 'POST',
        body: JSON.stringify({ to }),
      }),
  })
  const quota = s.quotaMonthly
  const ratio = quota ? Math.min(1, s.usedThisMonth / quota) : 0

  return (
    <div className="panel sms">
      {s.inherited && (
        <p className="muted small">
          Ce sous-espace utilise les réglages et le forfait de {s.inherited.name}.
        </p>
      )}
      {s.mode === 'OWN' && s.config ? (
        <>
          <p>
            Les SMS partent par le compte propre de l’espace :{' '}
            <strong>
              {s.config.provider === 'twilio' ? 'Twilio' : `agrégateur ${hostOf(s.config.url)}`}
            </strong>
            {s.config.from ? <>, expéditeur {s.config.from}</> : null}. Ils ne sont pas décomptés
            par la plateforme.
          </p>
        </>
      ) : (
        <>
          <p>
            Les SMS partent par le compte de la plateforme
            {quota === null ? ', sans limite mensuelle.' : '.'}
          </p>
          {quota !== null && (
            <div className="sms-meter">
              <div className="sms-meter-label">
                <span>Ce mois-ci</span>
                <strong>
                  {s.usedThisMonth} sur {quota} SMS
                </strong>
              </div>
              <div
                className={ratio >= 1 ? 'meter meter-full' : 'meter'}
                role="meter"
                aria-valuemin={0}
                aria-valuemax={quota}
                aria-valuenow={s.usedThisMonth}
                aria-label="SMS envoyés ce mois-ci"
              >
                <span style={{ inlineSize: `${ratio * 100}%` }} />
              </div>
              {ratio >= 1 && (
                <p className="small sms-full">
                  Forfait épuisé : les alertes par SMS reprendront le 1er du mois. Les e-mails et
                  webhooks continuent.
                </p>
              )}
            </div>
          )}
        </>
      )}
      <form
        className="inline-form sms-test"
        onSubmit={(e) => {
          e.preventDefault()
          test.mutate(String(new FormData(e.currentTarget).get('to')))
        }}
      >
        <label>
          Envoyer un SMS d’essai au
          <input
            name="to"
            type="tel"
            required
            pattern="\+[1-9][0-9]{6,14}"
            placeholder="+229 01 00 00 00 00"
            onInput={(e) => (e.currentTarget.value = e.currentTarget.value.replace(/\s/g, ''))}
          />
        </label>
        <button type="submit" className="button button-quiet" disabled={test.isPending}>
          Envoyer l’essai
        </button>
      </form>
      {test.data && (
        <p className={test.data.ok ? 'small delivery-succeeded' : 'small form-error'} role="status">
          {test.data.ok ? 'SMS d’essai envoyé.' : `Échec de l’envoi : ${test.data.error}`}
        </p>
      )}
      {test.isError && (
        <p className="form-error small" role="alert">
          {test.error.message}
        </p>
      )}
    </div>
  )
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function SmsForm({ settings: s, onDone }: { settings: SmsSettings; onDone: () => void }) {
  const client = useQueryClient()
  const [mode, setMode] = useState(s.mode)
  const [provider, setProvider] = useState<'twilio' | 'http'>(s.config?.provider ?? 'http')
  const twilio = s.config?.provider === 'twilio' ? s.config : null
  const http = s.config?.provider === 'http' ? s.config : null
  const save = useMutation({
    mutationFn: (body: object) =>
      api<SmsSettings>(`/tenants/${s.tenantId}/sms`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: (data) => {
      client.setQueryData(['sms', s.tenantId], data)
      onDone()
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (mode === 'PLATFORM') return save.mutate({ mode })
    const f = new FormData(e.currentTarget)
    const body: Record<string, unknown> = { mode, provider }
    for (const [k, v] of f.entries())
      if (typeof v === 'string' && v !== '' && !k.endsWith('-choice')) body[k] = v
    save.mutate(body)
  }

  return (
    <form className="panel hook-form sms-form" onSubmit={submit}>
      <fieldset>
        <legend>Compte d’envoi</legend>
        <label className="radio">
          <input
            type="radio"
            name="mode-choice"
            checked={mode === 'PLATFORM'}
            onChange={() => setMode('PLATFORM')}
          />
          Celui de la plateforme
          {s.quotaMonthly !== null ? `, ${s.quotaMonthly} SMS par mois` : ''}
        </label>
        <label className="radio">
          <input
            type="radio"
            name="mode-choice"
            checked={mode === 'OWN'}
            onChange={() => setMode('OWN')}
          />
          Le compte de l’espace, chez son propre fournisseur
        </label>
      </fieldset>

      {mode === 'OWN' && (
        <>
          <fieldset>
            <legend>Fournisseur</legend>
            <label className="radio">
              <input
                type="radio"
                name="provider-choice"
                checked={provider === 'http'}
                onChange={() => setProvider('http')}
              />
              Agrégateur SMS (API HTTP)
            </label>
            <label className="radio">
              <input
                type="radio"
                name="provider-choice"
                checked={provider === 'twilio'}
                onChange={() => setProvider('twilio')}
              />
              Twilio
            </label>
          </fieldset>
          {provider === 'twilio' ? (
            <>
              <label>
                Account SID
                <input name="accountSid" required defaultValue={twilio?.accountSid} />
              </label>
              <label>
                Auth token
                <input
                  name="authToken"
                  type="password"
                  required={!twilio?.authToken}
                  placeholder={twilio?.authToken ?? ''}
                  autoComplete="off"
                />
                {twilio?.authToken && <span className="hint">Laisser vide pour le garder</span>}
              </label>
              <label>
                Expéditeur
                <input name="from" required defaultValue={twilio?.from} placeholder="+229…" />
              </label>
            </>
          ) : (
            <>
              <label className="wide">
                Adresse de l’API
                <input
                  name="url"
                  type="url"
                  required
                  defaultValue={http?.url}
                  placeholder="https://api.agregateur.bj/v1/sms"
                />
              </label>
              <label>
                Format
                <select name="contentType" defaultValue={http?.contentType ?? 'json'}>
                  <option value="json">JSON</option>
                  <option value="form">Formulaire</option>
                </select>
              </label>
              <label>
                En-tête d’authentification
                <input
                  name="headerName"
                  defaultValue={http?.headerName}
                  placeholder="Authorization"
                />
              </label>
              <label>
                Valeur
                <input
                  name="headerValue"
                  type="password"
                  placeholder={http?.headerValue ?? 'Bearer …'}
                  autoComplete="off"
                />
                {http?.headerValue && <span className="hint">Laisser vide pour la garder</span>}
              </label>
              <label>
                Expéditeur
                <input name="from" defaultValue={http?.from} placeholder="SINUSIOT" />
              </label>
              <label className="full">
                Corps de la requête
                <textarea
                  name="body"
                  required
                  rows={3}
                  defaultValue={
                    http?.body ?? '{"to": "{{to}}", "message": "{{text}}", "sender": "{{from}}"}'
                  }
                />
                <span className="hint">
                  {'{{to}}'}, {'{{text}}'} et {'{{from}}'} sont remplacés par le numéro, le message
                  et l’expéditeur.
                </span>
              </label>
            </>
          )}
          <p className="muted small form-note">
            Les identifiants sont chiffrés. Ils ne sont plus affichés en clair après
            l’enregistrement.
          </p>
        </>
      )}
      <div className="form-actions">
        <button className="button" type="submit" disabled={save.isPending}>
          Enregistrer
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

// --- Réseau LoRaWAN ---

function LorawanNetwork({ tenant }: { tenant: TenantDetail }) {
  const client = useQueryClient()
  const { me, role } = useSession()
  const state = useTenantNetwork(tenant.id)
  const servers = useQuery({
    queryKey: ['network-servers'],
    queryFn: () => api<NetworkServer[]>('/network-servers'),
    enabled: me.isSuperAdmin && state.data?.linked === false && !tenant.parent,
  })
  const profiles = useDeviceProfiles(tenant.id, state.data?.linked === true)
  const link = useMutation({
    mutationFn: (networkServerId?: string) =>
      api(`/tenants/${tenant.id}/network`, {
        method: 'PUT',
        body: JSON.stringify(networkServerId ? { networkServerId } : {}),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['tenant-network'] }),
  })

  if (state.isPending || state.isError) return null
  const s = state.data
  // Un sous-espace d'un espace non raccordé n'a rien à montrer ni à faire.
  if (!s.linked && s.isSubtenant && !s.parentLinked) return null

  return (
    <section aria-labelledby="lorawan-title">
      <h2 id="lorawan-title">Réseau LoRaWAN</h2>
      <div className="panel sms">
        {s.linked && s.link ? (
          <>
            <p>
              Raccordé au serveur <strong>{s.link.networkServer.name}</strong>
              {s.isSubtenant ? ', dans le locataire de l’espace parent.' : '.'} Les objets LoRaWAN
              de cet espace ont leur application dans ChirpStack.
            </p>
            <p className="muted small">
              Application ChirpStack <code>{s.link.externalApplicationId}</code>
            </p>
            <h3 className="sub-title">Profils d’objets disponibles</h3>
            {profiles.isPending ? (
              <p className="muted small">Chargement…</p>
            ) : profiles.isError ? (
              <p className="form-error small">{profiles.error.message}</p>
            ) : profiles.data.length === 0 ? (
              <p className="muted small">
                Aucun profil : l’opérateur de la plateforme en crée dans ChirpStack.
              </p>
            ) : (
              <div className="table-scroll">
                <ProfileTable profiles={profiles.data} />
              </div>
            )}
            <p className="small">
              <Link to="/espace/mises-a-jour">Mises à jour par radio</Link>
              <span className="muted"> : envoyer un nouveau micrologiciel aux objets.</span>
            </p>
            {(me.isSuperAdmin || canAct(role, 'ADMIN')) && (
              <Reconciliation tenantId={tenant.id} link={s.link} />
            )}
          </>
        ) : s.isSubtenant ? (
          <>
            <p>Ce sous-espace n’a pas encore son application dans ChirpStack.</p>
            <button
              type="button"
              className="button button-quiet"
              disabled={link.isPending}
              onClick={() => link.mutate(undefined)}
            >
              Raccorder le sous-espace
            </button>
          </>
        ) : me.isSuperAdmin ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              link.mutate(String(new FormData(e.currentTarget).get('server')) || undefined)
            }}
          >
            <p className="full-line">
              L’espace n’est pas raccordé. Le raccordement crée son locataire dans ChirpStack et une
              application pour lui et pour chacun de ses sous-espaces.
            </p>
            {servers.data && servers.data.length > 0 ? (
              <>
                <label>
                  <span className="visually-hidden">Serveur réseau</span>
                  <select name="server" defaultValue={servers.data.find((x) => x.isDefault)?.id}>
                    {servers.data.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                        {x.isDefault ? ' (par défaut)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="button" disabled={link.isPending}>
                  {link.isPending ? 'Raccordement…' : 'Raccorder au réseau'}
                </button>
              </>
            ) : (
              <p className="muted small">
                Ajoutez d’abord un serveur dans Réseau, Serveurs réseau.
              </p>
            )}
          </form>
        ) : (
          <p className="muted">
            L’espace n’est pas encore raccordé au réseau LoRaWAN. L’opérateur de la plateforme s’en
            charge.
          </p>
        )}
        {link.isError && (
          <p className="form-error small" role="alert">
            {link.error.message}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * Rapprochement : objets de l'application ChirpStack de l'espace absents de
 * SinusIoT (à importer) et objets déclarés dans SinusIoT absents du réseau.
 */
function Reconciliation({
  tenantId,
  link,
}: {
  tenantId: string
  link: { driftCount: number | null; reconciledAt: string | null }
}) {
  const client = useQueryClient()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const compare = useMutation({
    mutationFn: () => api<LorawanReconciliation>(`/tenants/${tenantId}/lorawan/reconciliation`),
    onSuccess: (r) => {
      setSelected(new Set(r.onlyInNetwork.filter((d) => d.importable).map((d) => d.devEui)))
      void client.invalidateQueries({ queryKey: ['tenant-network', tenantId] })
    },
  })
  const doImport = useMutation({
    mutationFn: (devEuis: string[]) =>
      api<LorawanImportResult>(`/tenants/${tenantId}/lorawan/import`, {
        method: 'POST',
        body: JSON.stringify({ devEuis }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['overview', tenantId] })
      void client.invalidateQueries({ queryKey: ['tenant', tenantId] })
      compare.mutate()
    },
  })
  const r = compare.data
  const toggle = (eui: string) =>
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(eui)) next.delete(eui)
      else next.add(eui)
      return next
    })

  return (
    <div className="reconcile">
      <h3 className="sub-title">Rapprochement avec le serveur réseau</h3>
      <p className="muted small">
        {link.reconciledAt === null
          ? 'Jamais fait. SinusIoT compare les deux côtés toutes les heures.'
          : link.driftCount === 0
            ? `Aucun écart ${formatAgo(link.reconciledAt)}.`
            : `${link.driftCount} écart${(link.driftCount ?? 0) > 1 ? 's' : ''} ${formatAgo(link.reconciledAt)}.`}
      </p>
      <button
        type="button"
        className="button button-quiet"
        disabled={compare.isPending}
        onClick={() => compare.mutate()}
      >
        {compare.isPending ? 'Comparaison…' : 'Comparer maintenant'}
      </button>
      {compare.isError && (
        <p className="form-error small" role="alert">
          {compare.error.message}
        </p>
      )}
      {doImport.data && (
        <p className="small" role="status">
          {doImport.data.imported.length} objet{doImport.data.imported.length > 1 ? 's' : ''}{' '}
          importé{doImport.data.imported.length > 1 ? 's' : ''}.
          {doImport.data.skipped.map((x) => (
            <span key={x.devEui} className="block">
              <span className="ident">{x.devEui}</span> non importé : {x.reason}.
            </span>
          ))}
        </p>
      )}
      {doImport.isError && (
        <p className="form-error small" role="alert">
          {doImport.error.message}
        </p>
      )}
      {r && (
        <>
          <p className="small">
            {r.inBoth} objet{r.inBoth > 1 ? 's' : ''} des deux côtés.
            {r.driftCount === 0 && ' Les deux côtés concordent.'}
          </p>
          {r.onlyInNetwork.length > 0 && (
            <form
              className="reconcile-block"
              onSubmit={(e) => {
                e.preventDefault()
                doImport.mutate([...selected])
              }}
            >
              <h4>Seulement dans {r.networkServer}</h4>
              <p className="muted small">
                Ces objets existent dans l’application de l’espace mais pas dans SinusIoT : leurs
                données sont ignorées. L’import les déclare ici ; leurs clés restent dans le serveur
                réseau.
              </p>
              <div className="table-scroll">
                <table className="members">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="visually-hidden">Importer</span>
                      </th>
                      <th scope="col">Nom</th>
                      <th scope="col">DevEUI</th>
                      <th scope="col">Profil</th>
                      <th scope="col">Activité</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.onlyInNetwork.map((d) => (
                      <tr key={d.devEui}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Importer ${d.name || d.devEui}`}
                            checked={selected.has(d.devEui)}
                            disabled={!d.importable}
                            onChange={() => toggle(d.devEui)}
                          />
                        </td>
                        <td>
                          {d.name || '—'}
                          {!d.importable && (
                            <span className="muted small block">déclaré dans un autre espace</span>
                          )}
                        </td>
                        <td className="ident">{d.devEui}</td>
                        <td>{d.deviceProfileName ?? '—'}</td>
                        <td className="muted">
                          {d.lastSeenAt ? formatAgo(d.lastSeenAt) : 'jamais vu'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="submit"
                className="button"
                disabled={selected.size === 0 || doImport.isPending}
              >
                {doImport.isPending
                  ? 'Import…'
                  : `Importer ${selected.size} objet${selected.size > 1 ? 's' : ''}`}
              </button>
            </form>
          )}
          {r.onlyInPlatform.length > 0 && (
            <div className="reconcile-block">
              <h4>Seulement dans SinusIoT</h4>
              <p className="muted small">
                Ces objets sont déclarés ici mais absents de l’application de l’espace : le serveur
                réseau ne transmet pas leurs messages. Recréez-les dans le serveur réseau ou
                supprimez-les de SinusIoT.
              </p>
              <ul className="plain-list">
                {r.onlyInPlatform.map((d) => (
                  <li key={d.id}>
                    <Link to={`/objets/${d.id}`}>{d.name}</Link>{' '}
                    <span className="ident muted">{d.devEui}</span>
                    {d.managed && <span className="muted small"> (créé par SinusIoT)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}
