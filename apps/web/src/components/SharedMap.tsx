import { useEffect } from 'react'
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { deviceState, STATE_LABEL, type DeviceState } from '../lib/device-state'
import { formatAgo } from '../lib/format'
import type { SharedDevice } from '../lib/shared'

const STATE_STYLE: Record<DeviceState, { color: string; fill: string; dash?: string }> = {
  active: { color: '#ffffff', fill: 'var(--good)' },
  silent: { color: '#ffffff', fill: 'var(--warning)' },
  never: { color: 'var(--ink-soft)', fill: '#ffffff', dash: '2 2' },
  disabled: { color: '#ffffff', fill: 'var(--ink-soft)' },
}

/** Carte des objets partagés ; un clic choisit l'objet dont on montre la courbe. */
export default function SharedMap({
  devices,
  selected,
  onSelect,
}: {
  devices: SharedDevice[]
  selected: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div className="map shared-map">
      <MapContainer center={[9.3, 2.3]} zoom={7} scrollWheelZoom={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds devices={devices} />
        {devices.map((d) => {
          const state = deviceState(d)
          const style = STATE_STYLE[state]
          return (
            <CircleMarker
              key={d.id}
              center={[d.latitude!, d.longitude!]}
              radius={d.id === selected ? 11 : 8}
              pathOptions={{
                color: d.id === selected ? 'var(--indigo)' : style.color,
                weight: d.id === selected ? 3 : 2,
                fillColor: style.fill,
                fillOpacity: 1,
                dashArray: style.dash,
              }}
              eventHandlers={{ click: () => onSelect(d.id) }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                <strong>{d.name}</strong>
                <br />
                {STATE_LABEL[state]}
                {d.lastSeenAt ? `, ${formatAgo(d.lastSeenAt)}` : ''}
              </Tooltip>
            </CircleMarker>
          )
        })}
      </MapContainer>
    </div>
  )
}

function FitBounds({ devices }: { devices: SharedDevice[] }) {
  const map = useMap()
  const key = devices.map((d) => d.id).join()
  useEffect(() => {
    if (!devices.length) return
    map.fitBounds(latLngBounds(devices.map((d) => [d.latitude!, d.longitude!])), {
      padding: [40, 40],
      maxZoom: 14,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}
