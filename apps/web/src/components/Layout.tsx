import { NavLink, Outlet, useLocation } from 'react-router'
import { useActiveAlerts, useNetwork } from '../lib/queries'
import { canAct, useSession } from '../lib/session'
import { Wordmark } from './Wordmark'
import type { Tenant } from '../lib/types'

export function Layout() {
  const { me, tenants, tenant, role, selectTenant, logout } = useSession()
  const { pathname } = useLocation()
  // La supervision du réseau ne dépend d'aucun espace.
  const needsTenant = !pathname.startsWith('/reseau') && !pathname.startsWith('/facturation')
  return (
    <div className="app">
      <aside className="rail">
        <Wordmark />
        {tenants.length > 1 ? (
          <label className="rail-tenant">
            <span className="visually-hidden">Espace</span>
            <select value={tenant?.id} onChange={(e) => selectTenant(e.target.value)}>
              {ordered(tenants).map(({ tenant: t, child }) => (
                <option key={t.id} value={t.id}>
                  {child ? `\u00a0\u00a0↳ ${t.name}` : t.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="rail-tenant-name">{tenant?.name}</p>
        )}
        <nav className="rail-nav" aria-label="Navigation principale">
          <NavLink to="/objets">Objets</NavLink>
          <NavLink to="/alertes">
            Alertes
            {tenant && <AlertCount tenantId={tenant.id} />}
          </NavLink>
          <NavLink to="/carte">Carte</NavLink>
          <NavLink to="/qualite">Qualité</NavLink>
          {canAct(role, 'OPERATOR') && <NavLink to="/integrations">Intégrations</NavLink>}
          {canAct(role, 'ADMIN') && (
            <NavLink to="/espace" end>
              Espace
            </NavLink>
          )}
          {canAct(role, 'ADMIN') && <NavLink to="/espace/securite">Sécurité</NavLink>}
          {me.isSuperAdmin && (
            <NavLink to="/reseau" className="rail-nav-platform">
              Réseau
              <OfflineCount />
            </NavLink>
          )}
          {me.isSuperAdmin && (
            <NavLink to="/facturation" className="rail-nav-platform">
              Facturation
            </NavLink>
          )}
        </nav>
        <div className="rail-user">
          <NavLink to="/compte" className="rail-account">
            {me.name}
          </NavLink>
          <button type="button" className="link" onClick={logout}>
            Se déconnecter
          </button>
        </div>
      </aside>
      <main className="main">
        {tenant || !needsTenant ? (
          <Outlet />
        ) : (
          <div className="page">
            <h1>Aucun espace</h1>
            <p className="muted">
              Votre compte n’est rattaché à aucun espace. Demandez à un administrateur de vous
              ajouter.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}

/** Chaque espace suivi de ses sous-espaces, pour le sélecteur. */
function ordered(tenants: Tenant[]) {
  const ids = new Set(tenants.map((t) => t.id))
  const roots = tenants.filter((t) => !t.parentId || !ids.has(t.parentId))
  return roots.flatMap((r) => [
    { tenant: r, child: !!r.parentId },
    ...tenants.filter((t) => t.parentId === r.id).map((t) => ({ tenant: t, child: true })),
  ])
}

/** Nombre d'alertes à traiter, à côté du lien. */
function AlertCount({ tenantId }: { tenantId: string }) {
  const alerts = useActiveAlerts(tenantId)
  const open = alerts.data?.filter((a) => a.status === 'OPEN').length ?? 0
  if (!open) return null
  return (
    <span className="nav-count">
      {open}
      <span className="visually-hidden"> à traiter</span>
    </span>
  )
}

/** Passerelles hors ligne, à côté du lien Réseau. */
function OfflineCount() {
  const network = useNetwork()
  const down = network.data?.summary.offline ?? 0
  if (!down) return null
  return (
    <span className="nav-count">
      {down}
      <span className="visually-hidden"> hors ligne</span>
    </span>
  )
}
