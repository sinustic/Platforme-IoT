import { useState, type FormEvent } from 'react'
import { Wordmark } from '../components/Wordmark'
import { login, loginSecondFactor } from '../lib/session'

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  // Jeton intermédiaire : la double authentification attend un code.
  const [mfaToken, setMfaToken] = useState<string | null>(null)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setPending(true)
    setError(null)
    try {
      if (mfaToken) {
        await loginSecondFactor(mfaToken, String(form.get('code')).trim())
        onLogin()
        return
      }
      const res = await login(String(form.get('email')), String(form.get('password')))
      if (res.mfaToken) setMfaToken(res.mfaToken)
      else onLogin()
    } catch (err) {
      if (mfaToken && err instanceof Error && /reconnectez-vous/.test(err.message)) {
        setMfaToken(null)
      }
      setError(err instanceof Error ? err.message : 'Connexion impossible')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="login">
      <div className="login-field" aria-hidden="true">
        <Coverage />
      </div>
      <form className="login-form" onSubmit={submit}>
        <Wordmark large />
        {mfaToken ? (
          <>
            <h1>Code de vérification</h1>
            <p className="muted small">
              Saisissez le code à 6 chiffres affiché par votre application d’authentification, ou
              l’un de vos codes de secours.
            </p>
            <label>
              Code
              <input
                key="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
                minLength={6}
                maxLength={20}
              />
            </label>
          </>
        ) : (
          <>
            <h1>Se connecter</h1>
            <label>
              Adresse e-mail
              <input name="email" type="email" autoComplete="username" required autoFocus />
            </label>
            <label>
              Mot de passe
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button" type="submit" disabled={pending}>
          {pending ? 'Connexion…' : mfaToken ? 'Valider' : 'Se connecter'}
        </button>
        {mfaToken && (
          <button type="button" className="link" onClick={() => setMfaToken(null)}>
            Revenir à l’identifiant et au mot de passe
          </button>
        )}
        <p className="muted small">
          Pas encore de compte ? L’administrateur de votre organisation vous en crée un.
        </p>
      </form>
    </div>
  )
}

/** Passerelles et leurs zones de couverture, objets dispersés : le terrain vu d'en haut. */
function Coverage() {
  const gateways = [
    { x: 210, y: 250, r: 190 },
    { x: 470, y: 420, r: 230 },
    { x: 300, y: 640, r: 170 },
  ]
  const devices = [
    [120, 180],
    [260, 140],
    [330, 300],
    [180, 360],
    [420, 260],
    [560, 330],
    [610, 520],
    [430, 560],
    [360, 470],
    [250, 560],
    [200, 720],
    [380, 740],
    [520, 680],
    [90, 470],
  ]
  return (
    <svg viewBox="0 0 700 900" preserveAspectRatio="xMidYMid slice">
      {gateways.map((g) =>
        [1, 0.72, 0.44].map((k) => (
          <circle key={`${g.x}-${k}`} cx={g.x} cy={g.y} r={g.r * k} className="coverage-ring" />
        )),
      )}
      {devices.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={4} className="coverage-device" />
      ))}
      {gateways.map((g) => (
        <rect
          key={g.x}
          x={g.x - 7}
          y={g.y - 7}
          width={14}
          height={14}
          className="coverage-gateway"
        />
      ))}
    </svg>
  )
}
