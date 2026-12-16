import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import { AlertsPage } from './pages/AlertsPage'
import { SessionProvider } from './lib/session'
import { DeviceDetailPage } from './pages/DeviceDetailPage'
import { DevicesPage } from './pages/DevicesPage'
import { GatewayPage } from './pages/GatewayPage'
import { IntegrationsPage } from './pages/IntegrationsPage'
import { NetworkPage } from './pages/NetworkPage'
import { FuotaPage } from './pages/FuotaPage'
import { CommandTemplatesPage } from './pages/CommandTemplatesPage'
import { SpacePage } from './pages/SpacePage'
import { NetworkServersPage } from './pages/NetworkServersPage'
import { LoginPage } from './pages/LoginPage'
import { UsagePage } from './pages/UsagePage'
import { BillingPage } from './pages/BillingPage'
import { AccountPage } from './pages/AccountPage'
import { MfaRequiredPage } from './pages/MfaRequiredPage'
import { SecurityPage } from './pages/SecurityPage'
import { QualityPage } from './pages/QualityPage'
import { CoveragePage } from './pages/CoveragePage'

// La carte (Leaflet) n'est chargée qu'à la demande.
const MapPage = lazy(() => import('./pages/MapPage'))
// Tableau de bord partagé : ouvert par un lien, sans compte.
const SharedDashboardPage = lazy(() => import('./pages/SharedDashboardPage'))

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="partage/:token"
          element={
            <Suspense fallback={<div className="shared" aria-busy="true" />}>
              <SharedDashboardPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Console />} />
      </Routes>
    </BrowserRouter>
  )
}

/** Console d'exploitation : exige une session. */
function Console() {
  return (
    <SessionProvider
      fallback={(onLogin) => <LoginPage onLogin={onLogin} />}
      mfaSetup={(me, done, logout) => <MfaRequiredPage me={me} onDone={done} onLogout={logout} />}
    >
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/objets" replace />} />
          <Route path="objets" element={<DevicesPage />} />
          <Route path="objets/:id" element={<DeviceDetailPage />} />
          <Route path="alertes" element={<AlertsPage />} />
          <Route path="qualite" element={<QualityPage />} />
          <Route path="integrations" element={<IntegrationsPage />} />
          <Route path="espace" element={<SpacePage />} />
          <Route path="espace/mises-a-jour" element={<FuotaPage />} />
          <Route path="espace/usage" element={<UsagePage />} />
          <Route path="facturation" element={<BillingPage />} />
          <Route path="espace/securite" element={<SecurityPage />} />
          <Route path="compte" element={<AccountPage />} />
          <Route path="espace/ordres" element={<CommandTemplatesPage />} />
          <Route path="reseau" element={<NetworkPage />} />
          <Route path="reseau/serveurs" element={<NetworkServersPage />} />
          <Route path="reseau/couverture" element={<CoveragePage scope="network" />} />
          <Route path="carte/couverture" element={<CoveragePage scope="tenant" />} />
          <Route path="reseau/:id" element={<GatewayPage />} />
          <Route
            path="carte"
            element={
              <Suspense fallback={<div className="page" aria-busy="true" />}>
                <MapPage />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/objets" replace />} />
        </Route>
      </Routes>
    </SessionProvider>
  )
}
