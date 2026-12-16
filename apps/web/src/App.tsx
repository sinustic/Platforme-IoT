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
import { SpacePage } from './pages/SpacePage'
import { NetworkServersPage } from './pages/NetworkServersPage'
import { LoginPage } from './pages/LoginPage'
import { AccountPage } from './pages/AccountPage'
import { MfaRequiredPage } from './pages/MfaRequiredPage'
import { SecurityPage } from './pages/SecurityPage'

// La carte (Leaflet) n'est chargée qu'à la demande.
const MapPage = lazy(() => import('./pages/MapPage'))

export default function App() {
  return (
    <BrowserRouter>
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
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="espace" element={<SpacePage />} />
            <Route path="espace/mises-a-jour" element={<FuotaPage />} />
            <Route path="espace/securite" element={<SecurityPage />} />
            <Route path="compte" element={<AccountPage />} />
            <Route path="reseau" element={<NetworkPage />} />
            <Route path="reseau/serveurs" element={<NetworkServersPage />} />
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
    </BrowserRouter>
  )
}
