import { NavLink, Outlet } from 'react-router'
import { useActiveAlerts } from '../lib/queries'
import { useSession } from '../lib/session'
import { Wordmark } from './Wordmark'

export function Layout() {
  const { me, tenants, tenant, selectTenant, logout } = useSession()
  return (
    <div className="app">
      <aside className="rail">
        <Wordmark />
        {tenants.length > 1 ? (
          <label className="rail-tenant">
            <span className="visually-hidden">Espace</span>
            <select value={tenant?.id} onChange={(e) => selectTenant(e.target.value)}>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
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
        </nav>
        <div className="rail-user">
          <span>{me.name}</span>
          <button type="button" className="link" onClick={logout}>
            Se déconnecter
          </button>
        </div>
      </aside>
      <main className="main">
        {tenant ? (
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
