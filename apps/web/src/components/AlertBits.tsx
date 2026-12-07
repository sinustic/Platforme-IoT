import type { AlertSeverity, AlertStatus } from '../lib/types'

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  INFO: 'Info',
  WARNING: 'Attention',
  CRITICAL: 'Critique',
}

const SEVERITY_ICON: Record<AlertSeverity, string> = {
  INFO: 'M12 8h.01M12 11v5',
  WARNING: 'M12 8v5m0 3h.01',
  CRITICAL: 'M12 7v6m0 4h.01',
}

/** Gravité : forme, icône et libellé, pas la couleur seule. */
export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return (
    <span className={`severity severity-${severity.toLowerCase()}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {severity === 'CRITICAL' ? (
          <path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z" className="shape" />
        ) : severity === 'WARNING' ? (
          <path d="M12 3l10 18H2z" className="shape" />
        ) : (
          <circle cx="12" cy="12" r="9" className="shape" />
        )}
        <path d={SEVERITY_ICON[severity]} className="mark" />
      </svg>
      {SEVERITY_LABEL[severity]}
    </span>
  )
}

export const STATUS_LABEL: Record<AlertStatus, string> = {
  OPEN: 'À traiter',
  ACKNOWLEDGED: 'Pris en charge',
  RESOLVED: 'Terminée',
}
