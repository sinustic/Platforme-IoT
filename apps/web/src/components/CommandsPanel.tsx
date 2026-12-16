import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { formatAgo, formatDateTime } from '../lib/format'
import type { CommandStatus, CommandTemplate, Device, DeviceCommand } from '../lib/types'

const COMMAND_STATUS_LABEL: Record<CommandStatus, string> = {
  QUEUED: 'En file',
  SENT: 'Envoyé',
  DELIVERED: 'Reçu par l’objet',
  FAILED: 'Échec',
  EXPIRED: 'Expiré',
  CANCELLED: 'Annulé',
}

const STATUS_ICON: Record<CommandStatus, string> = {
  QUEUED: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  SENT: 'M4 12h12m-5-5 5 5-5 5',
  DELIVERED: 'M5 12l5 5 9-10',
  FAILED: 'M6 6l12 12M18 6L6 18',
  EXPIRED: 'M12 7v5m0 4h.01',
  CANCELLED: 'M6 12h12',
}

export function CommandState({ status }: { status: CommandStatus }) {
  return (
    <span className={`state command-${status.toLowerCase()}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={STATUS_ICON[status]} />
      </svg>
      {COMMAND_STATUS_LABEL[status]}
    </span>
  )
}

const FREE = '__libre'

/** Libellé d'un ordre : modèle et valeur, ou charge brute. */
function commandText(c: DeviceCommand, t?: CommandTemplate) {
  if (c.value !== null) return `${c.label} : ${c.value}${t?.param?.unit ? ` ${t.param.unit}` : ''}`
  return c.label
}

/**
 * Ordres de l'objet : envoi (modèle de l'espace ou ordre libre), confirmation
 * avant l'envoi, historique et état de chaque ordre.
 */
export function CommandsPanel({
  device,
  canSend,
  canSendFree,
  canManageTemplates,
}: {
  device: Device
  canSend: boolean
  canSendFree: boolean
  canManageTemplates: boolean
}) {
  const client = useQueryClient()
  const key = ['device', device.id, 'commands']
  const templates = useQuery({
    queryKey: ['command-templates', device.tenantId],
    queryFn: () => api<CommandTemplate[]>(`/tenants/${device.tenantId}/command-templates`),
  })
  const history = useQuery({
    queryKey: key,
    queryFn: () => api<DeviceCommand[]>(`/devices/${device.id}/commands?limit=20`),
    // Tant qu'un ordre attend, on suit son état de près.
    refetchInterval: (q) =>
      q.state.data?.some((c) => c.status === 'QUEUED' || c.status === 'SENT') ? 10_000 : 60_000,
  })
  const [choice, setChoice] = useState('')
  const [pending, setPending] = useState<{ body: object; text: string } | null>(null)
  const send = useMutation({
    mutationFn: (body: object) =>
      api<DeviceCommand>(`/devices/${device.id}/commands`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      setPending(null)
      void client.invalidateQueries({ queryKey: key })
    },
  })
  const cancel = useMutation({
    mutationFn: () =>
      api<{ cancelled: number }>(`/devices/${device.id}/commands/queue`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  })

  const list = templates.data ?? []
  const selected = list.find((t) => t.id === choice)
  const byId = new Map(list.map((t) => [t.id, t]))
  const waiting = history.data?.filter((c) => c.status === 'QUEUED').length ?? 0
  const lorawan = device.source === 'chirpstack'

  function prepare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    send.reset()
    const f = new FormData(e.currentTarget)
    if (choice === FREE) {
      const fPort = Number(f.get('fPort'))
      const payloadHex = String(f.get('payloadHex')).trim()
      const confirmed = f.get('confirmed') === 'on'
      setPending({
        body: { fPort, payloadHex, confirmed },
        text: `Ordre libre : ${payloadHex.replace(/\s/g, '')} sur le port ${fPort}${confirmed ? ', avec accusé' : ''}`,
      })
    } else if (selected) {
      if (selected.param) {
        const value = Number(String(f.get('value')).replace(',', '.'))
        const unit = selected.param.unit ? ` ${selected.param.unit}` : ''
        setPending({
          body: { templateId: selected.id, value },
          text: `${selected.name} : ${value}${unit}`,
        })
      } else setPending({ body: { templateId: selected.id }, text: selected.name })
    }
  }

  return (
    <section aria-labelledby="commands-title">
      <h2 id="commands-title">Ordres</h2>
      <div className="panel commands">
        <p className="muted small">
          {lorawan
            ? 'L’ordre passe par la file du serveur réseau. Un objet de classe A ne l’entend qu’après son prochain message : comptez le temps d’une mesure.'
            : 'L’objet reçoit l’ordre sur MQTT ou le lit par l’API, puis en accuse réception.'}
        </p>

        {canSend && (
          <form className="command-form" onSubmit={prepare}>
            <label>
              Ordre
              <select
                value={choice}
                onChange={(e) => {
                  setChoice(e.target.value)
                  setPending(null)
                }}
                required
              >
                <option value="" disabled>
                  {list.length ? 'Choisir un ordre…' : 'Aucun modèle d’ordre'}
                </option>
                {list.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
                {canSendFree && <option value={FREE}>Ordre libre (octets bruts)…</option>}
              </select>
            </label>
            {selected?.param && (
              <label>
                {selected.param.label}
                {selected.param.unit ? ` (${selected.param.unit})` : ''}
                <input
                  key={selected.id}
                  name="value"
                  type="number"
                  required
                  step={1}
                  min={selected.param.min}
                  max={selected.param.max}
                  placeholder={`${selected.param.min} à ${selected.param.max}`}
                />
              </label>
            )}
            {choice === FREE && (
              <>
                <label className="command-port">
                  Port
                  <input name="fPort" type="number" min={1} max={223} defaultValue={10} required />
                </label>
                <label>
                  Charge (hexadécimal)
                  <input
                    name="payloadHex"
                    required
                    pattern="(0x)?([0-9A-Fa-f]{2}[\s:]?)+"
                    placeholder="01 00 0f"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="switch">
                  <input name="confirmed" type="checkbox" /> Demander un accusé
                </label>
              </>
            )}
            {selected?.description && <p className="muted small">{selected.description}</p>}
            <button type="submit" className="button" disabled={!choice || !!pending}>
              Envoyer…
            </button>
          </form>
        )}

        {pending && (
          <div className="command-confirm" role="alertdialog" aria-labelledby="confirm-text">
            <p id="confirm-text">
              Envoyer <strong>{pending.text}</strong> à {device.name} ?
            </p>
            <div className="form-actions">
              <button
                type="button"
                className="button"
                disabled={send.isPending}
                onClick={() => send.mutate(pending.body)}
                autoFocus
              >
                Confirmer l’envoi
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setPending(null)}
              >
                Annuler
              </button>
            </div>
          </div>
        )}
        {send.isError && (
          <p className="form-error" role="alert">
            {send.error.message}
          </p>
        )}
        {send.isSuccess && (
          <p className="small" role="status">
            Ordre mis en file. Son état se met à jour ci-dessous.
          </p>
        )}
        {canSend && !list.length && templates.isSuccess && (
          <p className="muted small">
            {canManageTemplates ? (
              <>
                Préparez les ordres courants (marche, arrêt, cadence de mesure) dans{' '}
                <Link to="/espace/ordres">Modèles d’ordres</Link>.
              </>
            ) : (
              'L’administrateur de l’espace n’a pas encore préparé de modèle d’ordre.'
            )}
          </p>
        )}

        <h3 className="command-history-title">Historique</h3>
        {history.isPending ? (
          <p className="muted small" aria-busy="true">
            Chargement…
          </p>
        ) : history.isError ? (
          <p className="form-error small">{history.error.message}</p>
        ) : history.data.length === 0 ? (
          <p className="muted small">Aucun ordre envoyé à cet objet.</p>
        ) : (
          <div className="table-wrap">
            <table className="commands-table">
              <thead>
                <tr>
                  <th scope="col">Ordre</th>
                  <th scope="col">État</th>
                  <th scope="col">Demandé</th>
                  <th scope="col">Par</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {commandText(c, c.templateId ? byId.get(c.templateId) : undefined)}
                      <span className="muted small ident command-bytes">
                        port {c.fPort} · {c.payloadHex}
                      </span>
                    </td>
                    <td>
                      <CommandState status={c.status} />
                      {c.error && <span className="small command-error">{c.error}</span>}
                      {c.status === 'QUEUED' && (
                        <span className="muted small command-error">
                          jusqu’au {formatDateTime(c.expiresAt)}
                        </span>
                      )}
                    </td>
                    <td title={formatDateTime(c.createdAt)}>{formatAgo(c.createdAt)}</td>
                    <td>{c.viaApiKey ? 'Clé API' : (c.createdByName ?? '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canSend && waiting > 0 && (
          <div className="form-actions">
            <button
              type="button"
              className="button button-quiet"
              disabled={cancel.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Annuler ${waiting > 1 ? `les ${waiting} ordres` : 'l’ordre'} en file pour ${device.name} ?`,
                  )
                )
                  cancel.mutate()
              }}
            >
              Annuler les ordres en file
            </button>
            {cancel.isError && (
              <span className="form-error small" role="alert">
                {cancel.error.message}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
