import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { canAct, useSession } from '../lib/session'
import type { CommandParam, CommandTemplate, ParamType } from '../lib/types'

const TYPES: { value: ParamType; label: string }[] = [
  { value: 'u8', label: 'Entier sur 1 octet (0 à 255)' },
  { value: 'u16', label: 'Entier sur 2 octets (0 à 65 535)' },
  { value: 'u32', label: 'Entier sur 4 octets' },
  { value: 'i8', label: 'Entier signé sur 1 octet' },
  { value: 'i16', label: 'Entier signé sur 2 octets' },
  { value: 'i32', label: 'Entier signé sur 4 octets' },
]

/** Modèles d'ordres de l'espace : ce que les opérateurs envoient d'un clic. */
export function CommandTemplatesPage() {
  const { tenant, role, me } = useSession()
  const tenantId = tenant!.id
  const isAdmin = me.isSuperAdmin || canAct(role, 'ADMIN')
  const client = useQueryClient()
  const key = ['command-templates', tenantId]
  const templates = useQuery({
    queryKey: key,
    queryFn: () => api<CommandTemplate[]>(`/tenants/${tenantId}/command-templates`),
  })
  const [editing, setEditing] = useState<CommandTemplate | 'new' | null>(null)
  const remove = useMutation({
    mutationFn: (id: string) => api(`/command-templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  })

  return (
    <div className="page">
      <nav className="crumbs">
        <Link to="/espace">Espace</Link>
      </nav>
      <header className="page-head">
        <div>
          <h1>Modèles d’ordres</h1>
          <p className="muted">
            Préparez les ordres courants (démarrer une pompe, changer la cadence de mesure) une fois
            pour toutes. Les opérateurs les envoient ensuite depuis la fiche de l’objet, sans
            manipuler d’octets.
          </p>
        </div>
        {isAdmin && editing === null && (
          <button type="button" className="button" onClick={() => setEditing('new')}>
            Nouveau modèle
          </button>
        )}
      </header>

      {editing && (
        <TemplateForm
          tenantId={tenantId}
          template={editing === 'new' ? null : editing}
          onDone={() => setEditing(null)}
        />
      )}

      {templates.isPending ? (
        <div aria-busy="true" />
      ) : templates.isError ? (
        <p className="form-error">{templates.error.message}</p>
      ) : templates.data.length === 0 ? (
        editing === null && (
          <div className="empty">
            <p>Aucun modèle d’ordre pour l’instant.</p>
            <p className="muted small">
              Le fabricant de l’objet indique, dans sa documentation, le port et les octets de
              chaque commande.
            </p>
          </div>
        )
      ) : (
        <div className="table-wrap">
          <table className="templates-table">
            <thead>
              <tr>
                <th scope="col">Nom</th>
                <th scope="col">Port</th>
                <th scope="col">Charge</th>
                <th scope="col">Paramètre</th>
                <th scope="col">Accusé</th>
                {isAdmin && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {templates.data.map((t) => (
                <tr key={t.id}>
                  <td>
                    {t.name}
                    {t.description && (
                      <span className="muted small command-bytes">{t.description}</span>
                    )}
                  </td>
                  <td>{t.fPort}</td>
                  <td>
                    <code>
                      {t.payloadHex}
                      {t.param ? ` + ${t.param.type}` : ''}
                    </code>
                  </td>
                  <td>
                    {t.param
                      ? `${t.param.label}, ${t.param.min} à ${t.param.max}${t.param.unit ? ` ${t.param.unit}` : ''}`
                      : '—'}
                  </td>
                  <td>{t.confirmed ? 'Oui' : 'Non'}</td>
                  {isAdmin && (
                    <td className="row-actions">
                      <button type="button" className="link" onClick={() => setEditing(t)}>
                        Modifier
                      </button>{' '}
                      <button
                        type="button"
                        className="link link-danger"
                        onClick={() => {
                          if (window.confirm(`Supprimer le modèle « ${t.name} » ?`))
                            remove.mutate(t.id)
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
      {remove.isError && (
        <p className="form-error" role="alert">
          {remove.error.message}
        </p>
      )}
    </div>
  )
}

function TemplateForm({
  tenantId,
  template,
  onDone,
}: {
  tenantId: string
  template: CommandTemplate | null
  onDone: () => void
}) {
  const client = useQueryClient()
  const [withParam, setWithParam] = useState(template?.param != null)
  const save = useMutation({
    mutationFn: (body: object) =>
      template
        ? api(`/command-templates/${template.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : api(`/tenants/${tenantId}/command-templates`, {
            method: 'POST',
            body: JSON.stringify(body),
          }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['command-templates', tenantId] })
      onDone()
    },
  })

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const s = (k: string) => String(f.get(k) ?? '').trim()
    const param: CommandParam | null = withParam
      ? {
          label: s('paramLabel'),
          unit: s('paramUnit') || null,
          type: s('paramType') as ParamType,
          min: Number(s('paramMin')),
          max: Number(s('paramMax')),
        }
      : null
    save.mutate({
      name: s('name'),
      description: s('description') || null,
      fPort: Number(s('fPort')),
      payloadHex: s('payloadHex'),
      confirmed: f.get('confirmed') === 'on',
      param,
    })
  }

  const p = template?.param
  return (
    <form className="panel fuota-form" onSubmit={submit}>
      <h2>{template ? `Modifier « ${template.name} »` : 'Nouveau modèle d’ordre'}</h2>
      <div className="fuota-fields">
        <label>
          Nom
          <input
            name="name"
            required
            maxLength={60}
            defaultValue={template?.name}
            placeholder="Démarrer la pompe"
          />
        </label>
        <label>
          Description
          <input name="description" maxLength={300} defaultValue={template?.description ?? ''} />
        </label>
      </div>
      <div className="fuota-fields">
        <label className="command-port">
          Port
          <input
            name="fPort"
            type="number"
            min={1}
            max={223}
            required
            defaultValue={template?.fPort ?? 10}
          />
        </label>
        <label>
          Octets (hexadécimal)
          <input
            name="payloadHex"
            defaultValue={template?.payloadHex ?? ''}
            pattern="(0x)?([0-9A-Fa-f]{2}[\s:]?)*"
            placeholder="01"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="switch">
          <input name="confirmed" type="checkbox" defaultChecked={template?.confirmed ?? false} />{' '}
          Demander un accusé à l’objet
        </label>
      </div>
      <label className="switch">
        <input
          type="checkbox"
          checked={withParam}
          onChange={(e) => setWithParam(e.target.checked)}
        />{' '}
        L’opérateur saisit une valeur, ajoutée après ces octets
      </label>
      {withParam && (
        <div className="fuota-fields">
          <label>
            Libellé de la valeur
            <input
              name="paramLabel"
              required
              maxLength={60}
              defaultValue={p?.label}
              placeholder="Cadence"
            />
          </label>
          <label className="command-port">
            Unité
            <input name="paramUnit" maxLength={20} defaultValue={p?.unit ?? ''} placeholder="min" />
          </label>
          <label>
            Codage
            <select name="paramType" defaultValue={p?.type ?? 'u16'}>
              {TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="command-port">
            Minimum
            <input name="paramMin" type="number" step={1} required defaultValue={p?.min ?? 1} />
          </label>
          <label className="command-port">
            Maximum
            <input name="paramMax" type="number" step={1} required defaultValue={p?.max ?? 1440} />
          </label>
        </div>
      )}
      <p className="muted small">
        La valeur est codée octet de poids fort en premier. Exemple : octets 02, valeur 15 sur 2
        octets, l’objet reçoit 02 00 0F.
      </p>
      {save.isError && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="button" disabled={save.isPending}>
          Enregistrer
        </button>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Annuler
        </button>
      </div>
    </form>
  )
}
