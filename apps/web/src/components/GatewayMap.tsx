import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { GATEWAY_STATE_LABEL } from '../lib/gateway'
import { formatAgo } from '../lib/format'
import type { Gateway, GatewayState } from '../lib/types'

const STYLE: Record<GatewayState, { color: string; fill: string; dash?: string }> = {
  ONLINE: { color: '#ffffff', fill: 'var(--good)' },
  OFFLINE: { color: '#ffffff', fill: 'var(--critical)' },
  NEVER_SEEN: { color: 'var(--ink-soft)', fill: '#ffffff', dash: '2 2' },
}

/** Carte des passerelles placées, colorées par état (la légende reprend les libellés). */
export default function GatewayMap({ gateways }: { gateways: Gateway[] }) {
  const navigate = useNavigate()
  const placed = gateways.filter((g) => g.latitude !== null && g.longitude !== null)
  return (
    <div className="map map-small">
      <MapContainer center={[9.3, 2.3]} zoom={6} scrollWheelZoom={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fit gateways={placed} />
        {placed.map((g) => {
          const s = STYLE[g.state]
          return (
            <CircleMarker
              key={g.id}
              center={[g.latitude!, g.longitude!]}
              radius={9}
              pathOptions={{
                color: s.color,
                weight: 2,
                fillColor: s.fill,
                fillOpacity: 1,
                dashArray: s.dash,
              }}
              eventHandlers={{ click: () => navigate(`/reseau/${g.id}`) }}
            >
              <Tooltip direction="top" offset={[0, -9]}>
                <strong>{g.name}</strong>
                <br />
                {GATEWAY_STATE_LABEL[g.state]}
                {g.lastSeenAt ? `, dernier signe ${formatAgo(g.lastSeenAt)}` : ''}
              </Tooltip>
            </CircleMarker>
          )
        })}
      </MapContainer>
    </div>
  )
}

function Fit({ gateways }: { gateways: Gateway[] }) {
  const map = useMap()
  const key = gateways.map((g) => g.id).join()
  useEffect(() => {
    if (!gateways.length) return
    map.fitBounds(latLngBounds(gateways.map((g) => [g.latitude!, g.longitude!])), {
      padding: [40, 40],
      maxZoom: 12,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}
