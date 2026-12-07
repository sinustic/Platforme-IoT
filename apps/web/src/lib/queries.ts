import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { Alert, DeviceOverview } from './types'

/** Objets du locataire avec dernières valeurs et signal (liste et carte). */
export function useOverview(tenantId: string) {
  return useQuery({
    queryKey: ['overview', tenantId],
    queryFn: () => api<DeviceOverview[]>(`/tenants/${tenantId}/devices/overview`),
    refetchInterval: 30_000,
  })
}

/** Alertes actives (ouvertes ou acquittées) du locataire, rafraîchies toutes les 30 s. */
export function useActiveAlerts(tenantId: string) {
  return useQuery({
    queryKey: ['alerts', tenantId, 'active'],
    queryFn: () => api<Alert[]>(`/tenants/${tenantId}/alerts?status=active`),
    refetchInterval: 30_000,
  })
}
