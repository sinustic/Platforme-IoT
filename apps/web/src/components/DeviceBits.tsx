import type { DeviceState, SignalQuality } from '../lib/device-state'
import { STATE_LABEL } from '../lib/device-state'
import { formatNumber } from '../lib/format'
import type { Signal } from '../lib/types'

const STATE_ICON: Record<DeviceState, string> = {
  active: 'M4 12h3l2-5 4 10 2-5h5',
  silent: 'M4 12h16',
  never: 'M12 7v6m0 4h.01',
  disabled: 'M6 6l12 12M18 6L6 18',
}

/** État de l'objet : icône et libellé, jamais la couleur seule. */
export function StateBadge({ state }: { state: DeviceState }) {
  return (
    <span className={`state state-${state}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={STATE_ICON[state]} />
      </svg>
      {STATE_LABEL[state]}
    </span>
  )
}

/** Fraîcheur de la dernière émission : la barre se vide jusqu'au seuil « muet ». */
export function FreshnessBar({ value }: { value: number }) {
  return (
    <span className="fresh" aria-hidden="true">
      <span style={{ inlineSize: `${Math.round(value * 100)}%` }} />
    </span>
  )
}

const QUALITY_LABEL: Record<SignalQuality, string> = { good: 'bon', fair: 'moyen', weak: 'faible' }
const QUALITY_BARS: Record<SignalQuality, number> = { good: 3, fair: 2, weak: 1 }

export function SignalMeter({
  signal,
  quality,
}: {
  signal: Signal | null
  quality: SignalQuality | null
}) {
  if (!signal || !quality || signal.rssi === null) return <span className="muted">—</span>
  const detail = [
    `${formatNumber(signal.rssi, 0)} dBm`,
    signal.snr !== null ? `SNR ${formatNumber(signal.snr, 1)} dB` : null,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <span className={`signal signal-${quality}`} title={detail}>
      <svg viewBox="0 0 18 14" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={i * 6}
            y={10 - i * 4}
            width={4}
            height={4 + i * 4}
            rx={1}
            className={i < QUALITY_BARS[quality] ? 'on' : 'off'}
          />
        ))}
      </svg>
      <span>{QUALITY_LABEL[quality]}</span>
      <span className="signal-detail">{detail}</span>
    </span>
  )
}
