import { useEffect } from 'react'
import {
  CircleMarker,
  MapContainer,
  Pane,
  Rectangle,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  cellValue,
  formatDb,
  levelOf,
  type CoverageMap as Coverage,
  type CoverageMetric,
} from '../lib/coverage'
import { formatDateTime } from '../lib/format'

/**
 * Mailles colorées par niveau de réception (une teinte, foncée = bien reçu)
 * et passerelles qui ont entendu les mappeurs. Rendu sur canevas : une
 * campagne de mesure peut compter des milliers de mailles.
 */
export default function CoverageMap({ data, metric }: { data: Coverage; metric: CoverageMetric }) {
  const names = new Map(data.gateways.map((g) => [g.id, g.name ?? g.id]))
  const placed = data.gateways.filter((g) => g.latitude !== null && g.longitude !== null)
  return (
    <div className="map coverage-map">
      <MapContainer center={[9.3, 2.3]} zoom={7} scrollWheelZoom preferCanvas zoomSnap={0.5}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fit data={data} />
        {data.cells.map((c) => {
          const level = levelOf(cellValue(c, metric), metric)
          return (
            <Rectangle
              key={`${c.row}:${c.col}`}
              bounds={[
                [c.bounds.south, c.bounds.west],
                [c.bounds.north, c.bounds.east],
              ]}
              pathOptions={{
                // Pas de contour : vues de loin, des mailles de 50 m disparaîtraient derrière.
                stroke: false,
                fillColor: level?.color ?? '#9aa3b2',
                fillOpacity: 0.8,
              }}
            >
              <Tooltip sticky>
                <strong>{level ? level.label : 'Niveau inconnu'}</strong>
                <br />
                RSSI médian {formatDb(c.rssi.median, 'dBm')}, meilleur{' '}
                {formatDb(c.rssi.best, 'dBm')}
                <br />
                SNR médian {formatDb(c.snr.median, 'dB')}, meilleur {formatDb(c.snr.best, 'dB')}
                <br />
                {c.samples} {c.samples > 1 ? 'points' : 'point'}, {c.gateways}{' '}
                {c.gateways > 1 ? 'passerelles' : 'passerelle'}
                {c.bestGateway ? ` (meilleure : ${names.get(c.bestGateway) ?? c.bestGateway})` : ''}
                <br />
                Dernier point le {formatDateTime(c.lastAt)}
              </Tooltip>
            </Rectangle>
          )
        })}
        {/* Les passerelles restent au-dessus des mailles. */}
        <Pane name="coverage-gateways" style={{ zIndex: 450 }}>
          {placed.map((g) => (
            <CircleMarker
              key={g.id}
              center={[g.latitude!, g.longitude!]}
              radius={8}
              pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#e3a21a', fillOpacity: 1 }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                <strong>{g.name ?? g.id}</strong>
                <br />
                {g.samples} réceptions, RSSI moyen {formatDb(g.rssi, 'dBm')}
              </Tooltip>
            </CircleMarker>
          ))}
        </Pane>
      </MapContainer>
    </div>
  )
}

/** Cadre la carte sur les mailles et les passerelles placées. */
function Fit({ data }: { data: Coverage }) {
  const map = useMap()
  const key = `${data.period}:${data.cellSizeM}:${data.cells.length}:${data.gateways.length}`
  useEffect(() => {
    const points: [number, number][] = [
      ...data.cells.flatMap((c): [number, number][] => [
        [c.bounds.south, c.bounds.west],
        [c.bounds.north, c.bounds.east],
      ]),
      ...data.gateways
        .filter((g) => g.latitude !== null && g.longitude !== null)
        .map((g): [number, number] => [g.latitude!, g.longitude!]),
    ]
    if (!points.length) return
    map.fitBounds(latLngBounds(points), { padding: [30, 30], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}
