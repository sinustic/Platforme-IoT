// Client de l'API SinusIoT : ajoute le jeton, transforme les erreurs en messages lisibles.

const TOKEN_KEY = 'sinusiot.token'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function getToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY)
  if (!token) return null
  // Jeton expiré : on l'oublie plutôt que d'attendre un 401.
  try {
    const { exp } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof exp === 'number' && exp * 1000 < Date.now()) {
      localStorage.removeItem(TOKEN_KEY)
      return null
    }
  } catch {
    return null
  }
  return token
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

let onUnauthorized: () => void = () => {}
export function handleUnauthorized(fn: () => void) {
  onUnauthorized = fn
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body) headers.set('Content-Type', 'application/json')

  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, { ...init, headers })
  } catch {
    throw new ApiError(0, 'Serveur injoignable. Vérifiez votre connexion.')
  }
  if (res.status === 401 && token) {
    setToken(null)
    onUnauthorized()
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message
    throw new ApiError(res.status, message ?? `Erreur ${res.status}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}
