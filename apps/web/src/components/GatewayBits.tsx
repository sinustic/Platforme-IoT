import { GATEWAY_STATE_LABEL } from '../lib/gateway'
import type { GatewayState } from '../lib/types'

const ICON: Record<GatewayState, string> = {
  // Antenne qui émet, antenne barrée, antenne seule.
  ONLINE:
    'M12 21v-9m0 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7.8 5.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4',
  OFFLINE: 'M12 21v-9m0 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 3l14 18',
  NEVER_SEEN: 'M12 21v-9m0 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
}

const CLASS: Record<GatewayState, string> = {
  ONLINE: 'state-active',
  OFFLINE: 'state-offline',
  NEVER_SEEN: 'state-never',
}

/** État d'une passerelle : icône et libellé, jamais la couleur seule. */
export function GatewayStateBadge({ state }: { state: GatewayState }) {
  return (
    <span className={`state ${CLASS[state]}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={ICON[state]} />
      </svg>
      {GATEWAY_STATE_LABEL[state]}
    </span>
  )
}
