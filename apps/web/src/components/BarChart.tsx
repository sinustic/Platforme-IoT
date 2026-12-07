import { useEffect, useMemo, useRef, useState } from 'react'
import { formatNumber } from '../lib/format'

const HEIGHT = 220
const PAD = { top: 12, right: 8, bottom: 28, left: 44 }

export interface Bar {
  time: string
  value: number
}

function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 }
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!
  return { top: Math.ceil(max / step) * step, step }
}

/**
 * Histogramme temporel à une seule série : une barre par heure ou par jour,
 * infobulle au survol ou au clavier.
 */
export function BarChart({
  bars,
  bucket,
  label,
  unit,
}: {
  bars: Bar[]
  bucket: 'hour' | 'day'
  label: string
  unit: string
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
    const { top, step } = niceMax(Math.max(0, ...bars.map((b) => b.value)))
    const ticks: number[] = []
    for (let v = 0; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(10)))
    const plotW = width - PAD.left - PAD.right
    const plotH = HEIGHT - PAD.top - PAD.bottom
    const slot = plotW / Math.max(1, bars.length)
    const barW = Math.max(2, Math.min(28, slot - 2))
    const y = (v: number) => PAD.top + (1 - v / top) * plotH
    const fmt = new Intl.DateTimeFormat(
      'fr-FR',
      bucket === 'hour'
        ? { hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short' },
    )
    const every = Math.max(1, Math.ceil(bars.length / (width < 520 ? 4 : 8)))
    return { ticks, slot, barW, y, fmt, every, plotH }
  }, [bars, bucket, width])

  const tooltipFmt = new Intl.DateTimeFormat(
    'fr-FR',
    bucket === 'hour' ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'full' },
  )
  const h = hover !== null ? bars[hover] : null
  const cx = (i: number) => PAD.left + geo.slot * i + geo.slot / 2

  return (
    <div className="chart" ref={wrap}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${label}, ${bars.length} ${bucket === 'hour' ? 'heures' : 'jours'}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setHover((v) => Math.min(bars.length - 1, (v ?? -1) + 1))
          if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? bars.length) - 1))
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
              {formatNumber(t, 0)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const top = geo.y(b.value)
          const bottom = geo.y(0)
          const hgt = Math.max(0, bottom - top)
          const x = cx(i) - geo.barW / 2
          const r = Math.min(4, geo.barW / 2, hgt)
          return (
            <g key={b.time}>
              {hgt > 0 && (
                <path
                  className={hover === i ? 'bar bar-hover' : 'bar'}
                  d={`M${x},${bottom}V${top + r}q0,-${r} ${r},-${r}h${geo.barW - 2 * r}q${r},0 ${r},${r}V${bottom}Z`}
                />
              )}
              {i % geo.every === 0 && (
                <text className="axis" x={cx(i)} y={HEIGHT - 8} textAnchor="middle">
                  {geo.fmt.format(new Date(b.time))}
                </text>
              )}
              <rect
                x={PAD.left + geo.slot * i}
                y={PAD.top}
                width={geo.slot}
                height={geo.plotH}
                fill="transparent"
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              />
            </g>
          )
        })}
      </svg>
      {h && (
        <div
          className="tooltip"
          style={{ left: Math.min(Math.max(cx(hover!), 90), width - 90), top: PAD.top }}
        >
          <strong>
            {formatNumber(h.value, 0)} {unit}
          </strong>
          <span>{tooltipFmt.format(new Date(h.time))}</span>
        </div>
      )}
    </div>
  )
}
