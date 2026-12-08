import { useEffect } from 'react'
import { Circle, CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { latLngBounds, type LatLngExpression } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { LocationEstimate } from '../lib/types'

/**
 * Position estimée (zone d'incertitude), passerelles qui ont reçu l'objet et
 * position déclarée, sur une petite carte.
 */
export default function EstimateMap({ data }: { data: LocationEstimate }) {
  const e = data.estimate!
  const placed = data.gateways.filter((g) => g.located)
  return (
    <div className="map map-small">
      <MapContainer center={[e.latitude, e.longitude]} zoom={12} scrollWheelZoom={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fit data={data} />
        <Circle
          center={[e.latitude, e.longitude]}
          radius={e.radiusM}
          pathOptions={{
            color: 'var(--data)',
            weight: 1.5,
            fillColor: 'var(--data)',
            fillOpacity: 0.12,
          }}
        >
          <Tooltip>Zone probable de l’objet</Tooltip>
        </Circle>
        {placed.map((g) => (
          <CircleMarker
            key={g.id}
            center={[g.latitude!, g.longitude!]}
            radius={7}
            pathOptions={{
              color: '#ffffff',
              weight: 2,
              fillColor: 'var(--indigo)',
              fillOpacity: 1,
            }}
          >
            <Tooltip direction="top" offset={[0, -7]}>
              <strong>{g.name ?? g.id}</strong>
              <br />
              {g.rssi} dBm en moyenne, {g.frames} trame{g.frames > 1 ? 's' : ''}
            </Tooltip>
          </CircleMarker>
        ))}
        {data.declared && (
          <CircleMarker
            center={[data.declared.latitude, data.declared.longitude]}
            radius={6}
            pathOptions={{ color: 'var(--ochre)', weight: 3, fillColor: '#ffffff', fillOpacity: 1 }}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              Position déclarée
            </Tooltip>
          </CircleMarker>
        )}
      </MapContainer>
    </div>
  )
}

function Fit({ data }: { data: LocationEstimate }) {
  const map = useMap()
  const e = data.estimate!
  const key = `${e.latitude},${e.longitude},${e.radiusM}`
  useEffect(() => {
    const pts: LatLngExpression[] = [
      [e.latitude, e.longitude],
      ...data.gateways
        .filter((g) => g.located)
        .map((g) => [g.latitude!, g.longitude!] as LatLngExpression),
    ]
    if (data.declared) pts.push([data.declared.latitude, data.declared.longitude])
    const bounds = latLngBounds(pts)
    // La zone d'incertitude entière doit être visible.
    const dLat = e.radiusM / 111_000
    bounds.extend([e.latitude + dLat, e.longitude]).extend([e.latitude - dLat, e.longitude])
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}
