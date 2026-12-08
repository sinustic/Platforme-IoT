import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { formatAgo } from '../lib/format'
import type { NetworkDeviceProfile, NetworkServer } from '../lib/types'

/** Serveurs réseau LoRaWAN raccordés à la plateforme. Opérateur de la plateforme. */
export function NetworkServersPage() {
  const [adding, setAdding] = useState(false)
  const servers = useQuery({
    queryKey: ['network-servers'],
    queryFn: () => api<NetworkServer[]>('/network-servers'),
  })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="muted small">
            <Link to="/reseau">Réseau</Link>
          </p>
          <h1>Serveurs réseau</h1>
          <p className="muted">
            Les serveurs ChirpStack auxquels les espaces se raccordent. Le serveur par défaut est
            proposé au raccordement et fournit la supervision des passerelles.
          </p>
        </div>
        {!adding && (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            Ajouter un serveur
          </button>
        )}
      </header>
      {adding && <ServerForm onDone={() => setAdding(false)} />}
      {servers.isPending ? (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      ) : servers.isError ? (
        <p className="form-error">{servers.error.message}</p>
      ) : servers.data.length === 0 ? (
        <div className="empty">
          <h2>Aucun serveur réseau</h2>
          <p className="muted">
            Ajoutez l’adresse de l’API de votre ChirpStack et une clé d’API administrateur créée
            dans ChirpStack (menu API keys).
          </p>
        </div>
      ) : (
        <ul className="hooks">
          {servers.data.map((s) => (
            <ServerItem key={s.id} server={s} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ServerForm({ onDone }: { onDone: () => void }) {
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: (body: object) =>
      api('/network-servers', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['network-servers'] })
      void client.invalidateQueries({ queryKey: ['network'] })
      onDone()
    },
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    create.mutate({
      name: f.get('name'),
      apiUrl: f.get('apiUrl'),
      apiToken: f.get('apiToken'),
      isDefault: f.get('isDefault') === 'on',
    })
  }
  return (
    <form className="panel hook-form" onSubmit={submit}>
      <label>
        Nom
        <input name="name" required minLength={2} maxLength={80} placeholder="Réseau central" />
      </label>
      <label className="wide">
        Adresse de l’API
        <input
          name="apiUrl"
          required
          placeholder="chirpstack:8080 ou https://reseau.exemple.bj"
          aria-describedby="api-url-hint"
        />
        <span id="api-url-hint" className="hint">
          Hôte et port de l’API gRPC ; https:// pour une connexion chiffrée.
        </span>
      </label>
      <label className="full">
        Clé d’API
        <input name="apiToken" type="password" required minLength={20} autoComplete="off" />
      </label>
      <label className="radio">
        <input type="checkbox" name="isDefault" />
        Serveur par défaut
      </label>
      <p className="muted small form-note">
        La connexion est vérifiée avant l’enregistrement. La clé est chiffrée et n’est plus
        affichée.
      </p>
      <div className="form-actions">
        <button className="button" type="submit" disabled={create.isPending}>
          {create.isPending ? 'Vérification…' : 'Ajouter le serveur'}
        </button>
        <button type="button" className="button button-quiet" onClick={onDone}>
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

function ServerItem({ server: s }: { server: NetworkServer }) {
  const client = useQueryClient()
  const [profilesOpen, setProfilesOpen] = useState(false)
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['network-servers'] })
    void client.invalidateQueries({ queryKey: ['network'] })
  }
  const check = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; tenants: number | null; error: string | null }>(
        `/network-servers/${s.id}/check`,
        { method: 'POST' },
      ),
    onSettled: refresh,
  })
  const makeDefault = useMutation({
    mutationFn: () =>
      api(`/network-servers/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api(`/network-servers/${s.id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  const profiles = useQuery({
    queryKey: ['network-servers', s.id, 'profiles'],
    queryFn: () => api<NetworkDeviceProfile[]>(`/network-servers/${s.id}/device-profiles`),
    enabled: profilesOpen,
  })
  const error = [makeDefault, remove].find((m) => m.isError)?.error

  return (
    <li className="hook">
      <div className="hook-main">
        <strong>{s.name}</strong>
        {s.isDefault && <span className="tag-default">par défaut</span>}
        <p className="muted small">
          ChirpStack, {s.apiUrl}, clé {s.apiTokenHint},{' '}
          {s._count.links === 0
            ? 'aucun espace raccordé'
            : `${s._count.links} ${s._count.links === 1 ? 'espace raccordé' : 'espaces raccordés'}`}
        </p>
        {s.lastError ? (
          <p className="small hook-state-off">
            Dernier essai {s.lastCheckAt ? formatAgo(s.lastCheckAt) : ''} : {s.lastError}
          </p>
        ) : check.data?.ok ? (
          <p className="small delivery-succeeded" role="status">
            Connexion vérifiée : {check.data.tenants} locataire
            {check.data.tenants === 1 ? '' : 's'} dans ChirpStack.
          </p>
        ) : null}
      </div>
      <div className="hook-actions">
        <button
          type="button"
          className="link"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? 'Test…' : 'Tester la connexion'}
        </button>
        <button type="button" className="link" onClick={() => setProfilesOpen((o) => !o)}>
          {profilesOpen ? 'Masquer les profils' : 'Profils globaux'}
        </button>
        {!s.isDefault && (
          <button type="button" className="link" onClick={() => makeDefault.mutate()}>
            Choisir par défaut
          </button>
        )}
        {s._count.links === 0 && (
          <button type="button" className="link link-danger" onClick={() => remove.mutate()}>
            Retirer<span className="visually-hidden"> {s.name}</span>
          </button>
        )}
      </div>
      {profilesOpen && (
        <div className="profiles">
          {profiles.isPending ? (
            <p className="muted small">Chargement…</p>
          ) : profiles.isError ? (
            <p className="form-error small">{profiles.error.message}</p>
          ) : profiles.data.length === 0 ? (
            <p className="muted small">
              Aucun profil global. Créez-en dans ChirpStack (Device profiles, sans locataire) : ils
              seront proposés à tous les espaces.
            </p>
          ) : (
            <ProfileTable profiles={profiles.data} />
          )}
        </div>
      )}
      {error && (
        <p className="form-error small" role="alert">
          {error.message}
        </p>
      )}
    </li>
  )
}

export function ProfileTable({ profiles }: { profiles: NetworkDeviceProfile[] }) {
  return (
    <table className="members">
      <thead>
        <tr>
          <th scope="col">Profil</th>
          <th scope="col">Région</th>
          <th scope="col">LoRaWAN</th>
          <th scope="col">Activation</th>
          <th scope="col">Portée</th>
        </tr>
      </thead>
      <tbody>
        {profiles.map((p) => (
          <tr key={p.id}>
            <td>{p.name}</td>
            <td>{p.region}</td>
            <td>{p.macVersion}</td>
            <td>
              {p.supportsOtaa ? 'OTAA' : 'ABP'}
              {p.supportsClassC ? ', classe C' : p.supportsClassB ? ', classe B' : ''}
            </td>
            <td>{p.tenantId ? 'cet espace' : 'tous les espaces'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
