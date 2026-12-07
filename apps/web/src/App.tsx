import { useEffect, useState } from 'react'
import './App.css'

type ApiState = 'loading' | 'ok' | 'ko'

interface Health {
  status: string
  version: string
}

function App() {
  const [state, setState] = useState<ApiState>('loading')
  const [health, setHealth] = useState<Health | null>(null)

  useEffect(() => {
    fetch('/api/v1/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: Health) => {
        setHealth(body)
        setState('ok')
      })
      .catch(() => setState('ko'))
  }, [])

  const label = {
    loading: 'Connexion à l’API…',
    ok: `API disponible (v${health?.version ?? '?'})`,
    ko: 'API injoignable',
  }[state]

  return (
    <main className="shell">
      <h1>SinusIoT</h1>
      <p>Socle en cours de développement : objets, mesures, alertes et tableaux de bord.</p>
      <span className="status">
        <span className={`dot ${state === 'loading' ? '' : state}`} />
        {label}
      </span>
    </main>
  )
}

export default App
