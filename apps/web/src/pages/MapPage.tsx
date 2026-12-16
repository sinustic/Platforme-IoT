import { useEffect, useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { deviceState, STATE_LABEL, type DeviceState } from '../lib/device-state'
import { formatAgo } from '../lib/format'
import { useSession } from '../lib/session'
import type { DeviceOverview } from '../lib/types'
import { useOverview } from '../lib/queries'

/** Centre du Bénin, quand aucun objet n'est placé. */
const DEFAULT_CENTER: [number, number] = [9.3, 2.3]

const STATE_STYLE: Record<DeviceState, { color: string; fill: string; dash?: string }> = {
  active: { color: '#ffffff', fill: 'var(--good)' },
  silent: { color: '#ffffff', fill: 'var(--warning)' },
  never: { color: 'var(--ink-soft)', fill: '#ffffff', dash: '2 2' },
  disabled: { color: '#ffffff', fill: 'var(--ink-soft)' },
}

export default function MapPage() {
  const { tenant } = useSession()
  const overview = useOverview(tenant!.id)
  const placed = useMemo(
    () => (overview.data ?? []).filter((d) => d.latitude !== null && d.longitude !== null),
    [overview.data],
  )
  const unplaced = (overview.data?.length ?? 0) - placed.length

  return (
    <div className="page page-map">
      <header className="page-head">
        <div>
          <h1>Carte</h1>
          <Link to="/carte/couverture">Couverture radio de vos mappeurs</Link>
        </div>
        <ul className="legend" aria-label="Légende">
          {(['active', 'silent', 'never', 'disabled'] as const).map((s) => (
            <li key={s}>
              <span className={`legend-dot legend-${s}`} aria-hidden="true" />
              {STATE_LABEL[s]}
            </li>
          ))}
        </ul>
      </header>
      {unplaced > 0 && (
        <p className="muted small">
          {unplaced === 1 ? '1 objet n’a' : `${unplaced} objets n’ont`} pas de position : ajoutez-la
          depuis la fiche de l’objet.
        </p>
      )}
      <div className="map">
        <MapContainer center={DEFAULT_CENTER} zoom={7} scrollWheelZoom>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitBounds devices={placed} />
          {placed.map((d) => (
            <DeviceMarker key={d.id} device={d} />
          ))}
        </MapContainer>
      </div>
    </div>
  )
}

function DeviceMarker({ device }: { device: DeviceOverview }) {
  const navigate = useNavigate()
  const state = deviceState(device)
  const style = STATE_STYLE[state]
  return (
    <CircleMarker
      center={[device.latitude!, device.longitude!]}
      radius={8}
      pathOptions={{
        color: style.color,
        weight: 2,
        fillColor: style.fill,
        fillOpacity: 1,
        dashArray: style.dash,
      }}
      eventHandlers={{ click: () => navigate(`/objets/${device.id}`) }}
    >
      <Tooltip direction="top" offset={[0, -8]}>
        <strong>{device.name}</strong>
        <br />
        {STATE_LABEL[state]}
        {device.lastSeenAt ? `, ${formatAgo(device.lastSeenAt)}` : ''}
      </Tooltip>
    </CircleMarker>
  )
}

function FitBounds({ devices }: { devices: DeviceOverview[] }) {
  const map = useMap()
  const key = devices.map((d) => d.id).join()
  useEffect(() => {
    if (!devices.length) return
    const bounds = latLngBounds(devices.map((d) => [d.latitude!, d.longitude!]))
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}
