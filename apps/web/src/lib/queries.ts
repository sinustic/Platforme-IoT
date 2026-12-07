import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { DeviceOverview } from './types'

/** Objets du locataire avec dernières valeurs et signal (liste et carte). */
export function useOverview(tenantId: string) {
  return useQuery({
    queryKey: ['overview', tenantId],
    queryFn: () => api<DeviceOverview[]>(`/tenants/${tenantId}/devices/overview`),
    refetchInterval: 30_000,
  })
}
