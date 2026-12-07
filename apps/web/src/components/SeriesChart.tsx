import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { formatNumber } from '../lib/format'
import type { SeriesPoint } from '../lib/types'

const HEIGHT = 280
const PAD = { top: 16, right: 16, bottom: 28, left: 52 }

const tickTime = (span: number) =>
  new Intl.DateTimeFormat(
    'fr-FR',
    span > 2 * 86400_000
      ? { day: 'numeric', month: 'short' }
      : { hour: '2-digit', minute: '2-digit' },
  )
const tooltipTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })

/** Graduations « rondes » couvrant [min, max]. */
function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1
    min -= d
    max += d
  }
  const raw = (max - min) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!
  const ticks: number[] = []
  const first = Math.floor(min / step)
  const last = Math.ceil(max / step)
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toFixed(10)))
  return ticks
}

/**
 * Courbe d'une grandeur : moyenne par intervalle (trait), étendue min–max
 * (bande claire), réticule et infobulle au survol ou au clavier.
 */
export function SeriesChart({
  points,
  from,
  to,
  label,
}: {
  points: SeriesPoint[]
  from: Date
  to: Date
  label: string
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const geo = useMemo(() => {
    const t0 = from.getTime()
    const t1 = to.getTime()
    const lo = Math.min(...points.map((p) => p.min))
    const hi = Math.max(...points.map((p) => p.max))
    const ticks = niceTicks(lo, hi)
    const y0 = ticks[0]
    const y1 = ticks[ticks.length - 1]
    const plotW = width - PAD.left - PAD.right
    const plotH = HEIGHT - PAD.top - PAD.bottom
    const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * plotW
    const y = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0 || 1)) * plotH
    const xs = points.map((p) => x(new Date(p.time).getTime()))
    const line = points
      .map((p, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${y(p.avg).toFixed(1)}`)
      .join('')
    const band =
      points.map((p, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${y(p.max).toFixed(1)}`).join('') +
      [...points]
        .reverse()
        .map((p, i) => `L${xs[points.length - 1 - i].toFixed(1)},${y(p.min).toFixed(1)}`)
        .join('') +
      'Z'
    const fmt = tickTime(t1 - t0)
    const n = width < 520 ? 3 : 5
    const xTicks = Array.from({ length: n }, (_, i) => t0 + ((t1 - t0) * i) / (n - 1))
    return { x, y, xs, ticks, line, band, fmt, xTicks, plotW }
  }, [points, from, to, width])

  function onMove(e: PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left + PAD.left
    let best = 0
    for (let i = 1; i < geo.xs.length; i++) {
      if (Math.abs(geo.xs[i] - px) < Math.abs(geo.xs[best] - px)) best = i
    }
    setHover(best)
  }

  const h = hover !== null ? points[hover] : null
  const hx = hover !== null ? geo.xs[hover] : 0

  return (
    <div className="chart" ref={wrap}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Courbe de ${label}, ${points.length} points`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setHover((v) => Math.min(points.length - 1, (v ?? -1) + 1))
          if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? points.length) - 1))
          if (e.key === 'Escape') setHover(null)
        }}
        onBlur={() => setHover(null)}
      >
        {geo.ticks.map((t) => (
          <g key={t}>
            <line
              className="grid"
              x1={PAD.left}
              x2={width - PAD.right}
              y1={geo.y(t)}
              y2={geo.y(t)}
            />
            <text className="axis" x={PAD.left - 8} y={geo.y(t)} dy="0.32em" textAnchor="end">
              {formatNumber(t)}
            </text>
          </g>
        ))}
        {geo.xTicks.map((t, i) => (
          <text
            key={t}
            className="axis"
            x={geo.x(t)}
            y={HEIGHT - 8}
            textAnchor={i === 0 ? 'start' : i === geo.xTicks.length - 1 ? 'end' : 'middle'}
          >
            {geo.fmt.format(t)}
          </text>
        ))}
        <path className="band" d={geo.band} />
        <path className="line" d={geo.line} />
        {points.length === 1 && (
          <circle className="dot" cx={geo.xs[0]} cy={geo.y(points[0].avg)} r={4} />
        )}
        {h && (
          <g className="crosshair">
            <line x1={hx} x2={hx} y1={PAD.top} y2={HEIGHT - PAD.bottom} />
            <circle cx={hx} cy={geo.y(h.avg)} r={5} />
          </g>
        )}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={geo.plotW}
          height={HEIGHT - PAD.top - PAD.bottom}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {h && (
        <div
          className="tooltip"
          style={{
            left: Math.min(Math.max(hx, 90), width - 90),
            top: PAD.top,
          }}
        >
          <strong>{formatNumber(h.avg)}</strong>
          <span>{tooltipTime.format(new Date(h.time))}</span>
          {h.count > 1 && (
            <span className="muted">
              {h.count} mesures, de {formatNumber(h.min)} à {formatNumber(h.max)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
