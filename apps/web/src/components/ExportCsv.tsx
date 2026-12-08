import { useState, type FormEvent } from 'react'
import { download } from '../lib/api'

const PERIODS = [
  { days: 7, label: '7 derniers jours' },
  { days: 30, label: '30 derniers jours' },
  { days: 90, label: '3 derniers mois' },
  { days: 365, label: '12 derniers mois' },
]

/** Export CSV des mesures sur une période, au format standard ou pour Excel. */
export function ExportCsv({ path, label }: { path: string; label: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const to = new Date()
    const from = new Date(to.getTime() - Number(f.get('days')) * 86400_000)
    const q = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
      sep: String(f.get('sep')),
    })
    setBusy(true)
    setError(null)
    try {
      await download(`${path}?${q}`, 'mesures.csv')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel export" onSubmit={submit}>
      <label>
        Période
        <select name="days" defaultValue="30">
          {PERIODS.map((p) => (
            <option key={p.days} value={p.days}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Format
        <select name="sep" defaultValue="semicolon">
          <option value="semicolon">Excel (point-virgule, virgule décimale)</option>
          <option value="comma">CSV standard (virgule, point décimal)</option>
        </select>
      </label>
      <button className="button button-quiet" type="submit" disabled={busy}>
        {busy ? 'Préparation…' : label}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
