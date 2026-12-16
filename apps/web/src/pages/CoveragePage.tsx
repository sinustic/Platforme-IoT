import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api, download } from '../lib/api'
import {
  CELL_SIZES,
  COVERAGE_PERIODS,
  formatDb,
  LEVELS,
  levelCounts,
  type CellSize,
  type CoverageMap as Coverage,
  type CoverageMetric,
  type CoveragePeriod,
} from '../lib/coverage'
import { formatAgo, formatNumber } from '../lib/format'
import { useSession } from '../lib/session'

const CoverageMap = lazy(() => import('../components/CoverageMap'))

/**
 * Carte de couverture : `network` pour l'opérateur (tous les objets),
 * `tenant` pour un espace (ses propres mappeurs).
 */
export function CoveragePage({ scope }: { scope: 'network' | 'tenant' }) {
  const { tenant } = useSession()
  const base = scope === 'network' ? '/network/coverage' : `/tenants/${tenant!.id}/coverage`
  const [period, setPeriod] = useState<CoveragePeriod>('30d')
  const [metric, setMetric] = useState<CoverageMetric>('rssi')
  const [cell, setCell] = useState<CellSize>(250)
  const [deviceId, setDeviceId] = useState('')
  const [gatewayId, setGatewayId] = useState('')
  const [exportError, setExportError] = useState<string | null>(null)

  const params = new URLSearchParams({ period, cell: String(cell) })
  if (deviceId) params.set('deviceId', deviceId)
  if (gatewayId) params.set('gatewayId', gatewayId)
  const qs = params.toString()

  const coverage = useQuery({
    queryKey: ['coverage', base, qs],
    queryFn: () => api<Coverage>(`${base}?${qs}`),
    placeholderData: (prev) => prev,
  })
  // Listes des filtres : sans filtre de mappeur ni de passerelle, pour garder tous les choix.
  const choices = useQuery({
    queryKey: ['coverage', base, 'choices', period],
    queryFn: () => api<Coverage>(`${base}?period=${period}&cell=1000`),
  })

  const save = (path: string, name: string, extra = '') => {
    setExportError(null)
    download(`${base}/${path}?${qs}${extra}`, name).catch((e: Error) => setExportError(e.message))
  }

  const data = coverage.data
  const counts = data ? levelCounts(data.cells, metric) : []
  const unit = metric === 'rssi' ? 'dBm' : 'dB'

  return (
    <div className="page page-coverage">
      <p className="crumbs">
        {scope === 'network' ? <Link to="/reseau">Réseau</Link> : <Link to="/carte">Carte</Link>}
      </p>
      <header className="page-head">
        <div>
          <h1>Couverture radio</h1>
          <p className="muted">
            Chaque trame d’un objet qui donne sa position GPS (mappeur de terrain, traceur) devient
            un point de mesure : la carte montre, par maille, le niveau de la meilleure passerelle
            qui l’a reçue.
          </p>
        </div>
        <div className="form-actions">
          <button
            type="button"
            className="button button-quiet"
            disabled={!data?.summary.samples}
            onClick={() => save('points.csv', 'couverture-points.csv', '&sep=semicolon')}
          >
            Points (CSV Excel)
          </button>
          <button
            type="button"
            className="button button-quiet"
            disabled={!data?.summary.cells}
            onClick={() => save('cells.geojson', 'couverture.geojson')}
          >
            Mailles (GeoJSON)
          </button>
        </div>
      </header>
      {exportError && (
        <p className="form-error" role="alert">
          {exportError}
        </p>
      )}

      <div className="toolbar coverage-filters">
        <div className="segmented" role="group" aria-label="Période">
          {COVERAGE_PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={period === p.key}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Indicateur">
          {(['rssi', 'snr'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}>
              {m === 'rssi' ? 'RSSI' : 'SNR'}
            </button>
          ))}
        </div>
        <label>
          <span className="visually-hidden">Taille des mailles</span>
          <select value={cell} onChange={(e) => setCell(Number(e.target.value) as CellSize)}>
            {CELL_SIZES.map((s) => (
              <option key={s} value={s}>
                Mailles de {s < 1000 ? `${s} m` : '1 km'}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="visually-hidden">Mappeur</span>
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Tous les mappeurs</option>
            {choices.data?.mappers.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {scope === 'network' ? `${m.name} (${m.tenantName})` : m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="visually-hidden">Passerelle</span>
          <select value={gatewayId} onChange={(e) => setGatewayId(e.target.value)}>
            <option value="">Toutes les passerelles</option>
            {choices.data?.gateways.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name ?? g.id}
              </option>
            ))}
          </select>
        </label>
      </div>

      {coverage.isError ? (
        <p className="form-error">Couverture indisponible : {coverage.error.message}</p>
      ) : !data ? (
        <div className="map coverage-map" aria-busy="true" />
      ) : data.summary.samples === 0 ? (
        <div className="empty">
          <h2>Aucun point de mesure sur la période</h2>
          <p className="muted">
            Déclarez un objet mappeur (par exemple un testeur de terrain LoRaWAN avec GPS) et
            parcourez la zone. Son décodeur doit fournir la position dans deux grandeurs{' '}
            <code>latitude</code> et <code>longitude</code> (ou <code>lat</code>/<code>lon</code>,
            éventuellement préfixées, comme <code>gps.lat</code>). Les trames sans position GPS (0,
            0) sont ignorées.
          </p>
        </div>
      ) : (
        <>
          <dl className="latest coverage-summary" aria-busy={coverage.isFetching}>
            <div>
              <dt>Points de mesure</dt>
              <dd>{formatNumber(data.summary.samples, 0)}</dd>
            </div>
            <div>
              <dt>Mailles couvertes</dt>
              <dd>
                {formatNumber(data.summary.cells, 0)}
                <span className="of"> soit {formatNumber(data.summary.areaKm2, 2)} km²</span>
              </dd>
            </div>
            <div>
              <dt>Mappeurs</dt>
              <dd>{data.summary.mappers}</dd>
            </div>
            <div>
              <dt>Passerelles</dt>
              <dd>{data.summary.gateways}</dd>
            </div>
          </dl>
          {data.summary.truncated && (
            <p className="muted small">
              Trop de mailles pour les afficher toutes : seules les plus mesurées le sont. Prenez
              des mailles plus grandes ou une période plus courte.
            </p>
          )}

          <ul
            className="legend coverage-legend"
            aria-label={`Légende, ${metric.toUpperCase()} médian`}
          >
            <li className="legend-title">{metric === 'rssi' ? 'RSSI' : 'SNR'} médian</li>
            {LEVELS[metric].map((l, i) => (
              <li key={l.label}>
                <span
                  className="legend-swatch"
                  style={{ background: l.color }}
                  aria-hidden="true"
                />
                {l.label}
                <span className="muted"> ({counts[i]})</span>
              </li>
            ))}
            <li>
              <span className="legend-dot legend-gateway" aria-hidden="true" />
              Passerelle
            </li>
          </ul>

          <Suspense fallback={<div className="map coverage-map" aria-busy="true" />}>
            <CoverageMap data={data} metric={metric} />
          </Suspense>

          <div className="coverage-tables">
            <section className="section">
              <h2>Mappeurs</h2>
              <div className="table-wrap">
                <table className="devices">
                  <thead>
                    <tr>
                      <th scope="col">Objet</th>
                      {scope === 'network' && <th scope="col">Espace</th>}
                      <th scope="col">Points</th>
                      <th scope="col">Dernier point</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.mappers.map((m) => (
                      <tr key={m.deviceId}>
                        <th scope="row">
                          {scope === 'tenant' ? (
                            <Link to={`/objets/${m.deviceId}`}>{m.name}</Link>
                          ) : (
                            m.name
                          )}
                        </th>
                        {scope === 'network' && <td data-label="Espace">{m.tenantName}</td>}
                        <td data-label="Points">{formatNumber(m.samples, 0)}</td>
                        <td data-label="Dernier point">{formatAgo(m.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="section">
              <h2>Passerelles qui ont reçu les mappeurs</h2>
              <div className="table-wrap">
                <table className="devices">
                  <thead>
                    <tr>
                      <th scope="col">Passerelle</th>
                      <th scope="col">Réceptions</th>
                      <th scope="col">RSSI moyen</th>
                      <th scope="col">SNR moyen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.gateways.map((g) => (
                      <tr key={g.id}>
                        <th scope="row">
                          {scope === 'network' && g.name ? (
                            <Link to={`/reseau/${g.id}`}>{g.name}</Link>
                          ) : (
                            (g.name ?? 'Passerelle hors SinusIoT')
                          )}
                          <span className="ident">{g.id}</span>
                        </th>
                        <td data-label="Réceptions">{formatNumber(g.samples, 0)}</td>
                        <td data-label="RSSI moyen">{formatDb(g.rssi, 'dBm')}</td>
                        <td data-label="SNR moyen">{formatDb(g.snr, 'dB')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          <p className="muted small">
            Valeur d’une maille : médiane, sur ses points, du meilleur {metric.toUpperCase()} reçu (
            {unit}). Seules les trames reçues apparaissent : une zone vide n’a pas été mesurée ou
            n’est pas couverte.
          </p>
        </>
      )}
    </div>
  )
}
