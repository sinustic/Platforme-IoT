import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { Alert, DeviceOverview, NetworkOverview } from './types'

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

/** Passerelles du réseau (opérateurs de la plateforme), rafraîchies toutes les 30 s. */
export function useNetwork(enabled = true) {
  return useQuery({
    queryKey: ['network'],
    queryFn: () => api<NetworkOverview>('/network/gateways'),
    refetchInterval: 30_000,
    enabled,
  })
}
