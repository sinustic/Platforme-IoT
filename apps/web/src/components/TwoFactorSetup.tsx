import { useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import { api } from '../lib/api'

/** Codes de secours affichés une seule fois, à copier ou télécharger. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n')
  const file = URL.createObjectURL(new Blob([`Codes de secours SinusIoT\n\n${text}\n`]))
  useEffect(() => () => URL.revokeObjectURL(file), [file])
  return (
    <div className="panel secret" role="status">
      <p>
        <strong>Codes de secours.</strong> Chacun permet une connexion si vous n’avez plus votre
        téléphone. Gardez-les en lieu sûr : ils ne seront plus affichés.
      </p>
      <ol className="recovery-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="form-actions">
        <a className="button button-quiet" href={file} download="sinusiot-codes-de-secours.txt">
          Télécharger
        </a>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => void navigator.clipboard?.writeText(text)}
        >
          Copier
        </button>
        <button type="button" className="button" onClick={onDone}>
          J’ai noté mes codes
        </button>
      </div>
    </div>
  )
}

/**
 * Activation de la double authentification : QR code à scanner dans une
 * application (Google Authenticator, Aegis, FreeOTP…), premier code, codes de secours.
 */
export function TwoFactorSetup({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!setup) return
    void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 200 }).then(setQr)
  }, [setup])

  async function start() {
    setPending(true)
    setError(null)
    try {
      setSetup(await api('/auth/2fa/setup', { method: 'POST' }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPending(false)
    }
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const code = String(new FormData(e.currentTarget).get('code')).replace(/\s/g, '')
    setPending(true)
    setError(null)
    try {
      const res = await api<{ recoveryCodes: string[] }>('/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code }),
      })
      setCodes(res.recoveryCodes)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPending(false)
    }
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!setup)
    return (
      <div className="form-actions">
        <button type="button" className="button" onClick={start} disabled={pending}>
          Activer la double authentification
        </button>
        {error && <p className="form-error small">{error}</p>}
      </div>
    )
  return (
    <form className="panel totp-setup" onSubmit={confirm}>
      <div className="totp-qr">
        {qr ? (
          <img src={qr} width={200} height={200} alt="QR code à scanner" />
        ) : (
          <div className="totp-qr-placeholder" aria-busy="true" />
        )}
      </div>
      <div className="totp-steps">
        <ol>
          <li>
            Ouvrez votre application d’authentification et scannez le QR code. Sans appareil photo,
            saisissez la clé : <code className="totp-secret">{group(setup.secret)}</code>
          </li>
          <li>Saisissez le code à 6 chiffres qu’elle affiche.</li>
        </ol>
        <label>
          Code
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            required
            autoFocus
          />
        </label>
        {error && <p className="form-error small">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="button" disabled={pending}>
            Vérifier et activer
          </button>
        </div>
      </div>
    </form>
  )
}

const group = (s: string) => s.replace(/(.{4})/g, '$1 ').trim()
