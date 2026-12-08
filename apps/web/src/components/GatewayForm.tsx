import { type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Gateway } from '../lib/types'

/** Nombre saisi à la française (virgule) ; vide : null. */
function num(f: FormData, k: string): number | null {
  const v = String(f.get(k) ?? '')
    .trim()
    .replace(',', '.')
  return v === '' ? null : Number(v)
}

/**
 * Création (sans `gateway`) ou modification d'une passerelle, dans le serveur
 * réseau par défaut. Réservé à l'opérateur de la plateforme.
 */
export function GatewayForm({
  gateway,
  onDone,
}: {
  gateway?: Gateway
  onDone: (g: Gateway) => void
}) {
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (body: object) =>
      gateway
        ? api<Gateway>(`/network/gateways/${gateway.id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : api<Gateway>('/network/gateways', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (g) => {
      void client.invalidateQueries({ queryKey: ['network'] })
      onDone(g)
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const description = String(f.get('description') ?? '').trim()
    save.mutate({
      ...(gateway ? {} : { id: String(f.get('id')).trim() }),
      name: String(f.get('name')).trim(),
      description: description || null,
      latitude: num(f, 'latitude'),
      longitude: num(f, 'longitude'),
      ...(f.get('altitude') !== '' ? { altitude: num(f, 'altitude') } : {}),
    })
  }

  return (
    <form className="panel add-device gateway-form" onSubmit={submit}>
      {!gateway && (
        <label>
          EUI de la passerelle
          <input
            name="id"
            required
            pattern="[0-9A-Fa-f]{16}"
            placeholder="16 caractères hexadécimaux"
            spellCheck={false}
          />
        </label>
      )}
      <label>
        Nom
        <input
          name="name"
          required
          maxLength={100}
          defaultValue={gateway?.name}
          placeholder="Château d’eau, Abomey-Calavi"
        />
      </label>
      <label className="wide">
        <span>
          Description <span className="muted small">(facultatif)</span>
        </span>
        <input
          name="description"
          maxLength={500}
          defaultValue={gateway?.description ?? ''}
          placeholder="Antenne 6 dBi, alimentation solaire"
        />
      </label>
      <label className="short">
        Latitude
        <input
          name="latitude"
          inputMode="decimal"
          defaultValue={gateway?.latitude ?? ''}
          placeholder="6,4489"
        />
      </label>
      <label className="short">
        Longitude
        <input
          name="longitude"
          inputMode="decimal"
          defaultValue={gateway?.longitude ?? ''}
          placeholder="2,3557"
        />
      </label>
      <label className="short">
        <span>
          Altitude <span className="muted small">(m)</span>
        </span>
        <input name="altitude" inputMode="decimal" placeholder="35" />
      </label>
      <button className="button" type="submit" disabled={save.isPending}>
        {save.isPending ? 'Enregistrement…' : gateway ? 'Enregistrer' : 'Créer la passerelle'}
      </button>
      {!gateway && (
        <p className="form-note muted small">
          La passerelle est créée dans le serveur réseau par défaut. Configurez-la ensuite avec
          l’adresse de ce serveur (Basics Station ou transfert UDP).
        </p>
      )}
      {save.isError && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  )
}
