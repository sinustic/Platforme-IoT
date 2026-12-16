import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RecoveryCodes, TwoFactorSetup } from '../components/TwoFactorSetup'
import { api } from '../lib/api'
import { formatDateTime } from '../lib/format'
import type { TwoFactorStatus } from '../lib/security-types'
import { useSession } from '../lib/session'

/** Mon compte : identité et double authentification. */
export function AccountPage() {
  const { me } = useSession()
  const client = useQueryClient()
  const status = useQuery({
    queryKey: ['2fa'],
    queryFn: () => api<TwoFactorStatus>('/auth/2fa'),
  })
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['2fa'] })
    void client.invalidateQueries({ queryKey: ['me'] })
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Mon compte</h1>
          <p className="muted">
            {me.name} · {me.email}
          </p>
        </div>
      </header>

      <section aria-labelledby="mfa-title">
        <h2 id="mfa-title">Double authentification</h2>
        {status.isPending ? (
          <p className="muted" aria-busy="true">
            Chargement…
          </p>
        ) : status.isError ? (
          <p className="form-error">{status.error.message}</p>
        ) : status.data.enabled ? (
          <Enabled status={status.data} onChange={refresh} />
        ) : (
          <div className="panel">
            <p>
              Inactive. En plus du mot de passe, un code à usage unique de votre téléphone sera
              demandé à chaque connexion.
              {status.data.required && ' Elle est obligatoire pour les administrateurs.'}
            </p>
            <TwoFactorSetup onDone={refresh} />
          </div>
        )}
      </section>
    </div>
  )
}

function Enabled({ status, onChange }: { status: TwoFactorStatus; onChange: () => void }) {
  const [mode, setMode] = useState<'codes' | 'disable' | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const code = String(form.get('code')).replace(/\s/g, '')
    setError(null)
    try {
      if (mode === 'codes') {
        const res = await api<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', {
          method: 'POST',
          body: JSON.stringify({ code }),
        })
        setCodes(res.recoveryCodes)
      } else {
        await api('/auth/2fa/disable', {
          method: 'POST',
          body: JSON.stringify({ code, password: String(form.get('password')) }),
        })
        onChange()
      }
      setMode(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  if (codes)
    return (
      <RecoveryCodes
        codes={codes}
        onDone={() => {
          setCodes(null)
          onChange()
        }}
      />
    )
  return (
    <div className="panel">
      <p>
        <span className="state state-active">Active</span> depuis le{' '}
        {status.enabledAt && formatDateTime(status.enabledAt)}. Codes de secours restants :{' '}
        <strong>{status.recoveryCodesLeft}</strong> sur 10.
      </p>
      {mode ? (
        <form className="inline-form" onSubmit={submit}>
          {mode === 'disable' && (
            <label>
              Mot de passe
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          )}
          <label>
            Code de l’application
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
            />
          </label>
          <button type="submit" className="button">
            {mode === 'codes' ? 'Générer de nouveaux codes' : 'Désactiver'}
          </button>
          <button type="button" className="link" onClick={() => setMode(null)}>
            Annuler
          </button>
        </form>
      ) : (
        <div className="form-actions">
          <button type="button" className="button button-quiet" onClick={() => setMode('codes')}>
            Nouveaux codes de secours
          </button>
          {!status.required && (
            <button type="button" className="link link-danger" onClick={() => setMode('disable')}>
              Désactiver
            </button>
          )}
        </div>
      )}
      {status.required && (
        <p className="muted small">
          Obligatoire pour les administrateurs : elle ne peut pas être désactivée.
        </p>
      )}
      {error && <p className="form-error small">{error}</p>}
    </div>
  )
}
