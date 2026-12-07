import { useState, type FormEvent } from 'react'
import { Wordmark } from '../components/Wordmark'
import { login } from '../lib/session'

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setPending(true)
    setError(null)
    try {
      await login(String(form.get('email')), String(form.get('password')))
      onLogin()
    } catch (err) {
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
        <h1>Se connecter</h1>
        <label>
          Adresse e-mail
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label>
          Mot de passe
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button" type="submit" disabled={pending}>
          {pending ? 'Connexion…' : 'Se connecter'}
        </button>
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
