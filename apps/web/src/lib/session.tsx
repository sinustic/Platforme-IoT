import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, getToken, handleUnauthorized, setToken } from './api'
import type { Me, Tenant, TenantRole } from './types'

interface Session {
  me: Me
  tenants: Tenant[]
  tenant: Tenant | null
  role: TenantRole | null
  selectTenant: (id: string) => void
  logout: () => void
}

const SessionContext = createContext<Session | null>(null)
const TENANT_KEY = 'sinusiot.tenant'

export function useSession(): Session {
  const session = use(SessionContext)
  if (!session) throw new Error('useSession hors de SessionProvider')
  return session
}

export async function login(email: string, password: string) {
  const res = await api<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  setToken(res.accessToken)
}

/** Charge le compte et ses locataires ; sans jeton valide, affiche `fallback` (connexion). */
export function SessionProvider({
  children,
  fallback,
}: {
  children: ReactNode
  fallback: (onLogin: () => void) => ReactNode
}) {
  const client = useQueryClient()
  const [token, setTokenState] = useState(getToken)
  const [tenantId, setTenantId] = useState(() => localStorage.getItem(TENANT_KEY))

  const logout = useCallback(() => {
    setToken(null)
    setTokenState(null)
    client.clear()
  }, [client])

  useEffect(() => handleUnauthorized(logout), [logout])

  const me = useQuery({
    queryKey: ['me', token],
    queryFn: () => api<Me>('/auth/me'),
    enabled: !!token,
  })
  const tenants = useQuery({
    queryKey: ['tenants', token],
    queryFn: () => api<Tenant[]>('/tenants'),
    enabled: !!token,
  })

  const value = useMemo<Session | null>(() => {
    if (!me.data || !tenants.data) return null
    const tenant = tenants.data.find((t) => t.id === tenantId) ?? tenants.data[0] ?? null
    const role: TenantRole | null = me.data.isSuperAdmin
      ? 'ADMIN'
      : (me.data.tenants.find((t) => t.id === tenant?.id)?.role ?? null)
    return {
      me: me.data,
      tenants: tenants.data,
      tenant,
      role,
      selectTenant: (id) => {
        localStorage.setItem(TENANT_KEY, id)
        setTenantId(id)
      },
      logout,
    }
  }, [me.data, tenants.data, tenantId, logout])

  if (!token) return fallback(() => setTokenState(getToken()))
  if (me.isError || tenants.isError) {
    return (
      <div className="boot">
        <p>Impossible de charger votre compte : {String((me.error ?? tenants.error)?.message)}</p>
        <button className="button" onClick={logout}>
          Se reconnecter
        </button>
      </div>
    )
  }
  if (!value) return <div className="boot" aria-busy="true" />
  return <SessionContext value={value}>{children}</SessionContext>
}

const RANK: Record<TenantRole, number> = { VIEWER: 1, OPERATOR: 2, ADMIN: 3 }
export function canAct(role: TenantRole | null, min: TenantRole): boolean {
  return role !== null && RANK[role] >= RANK[min]
}
