import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type {
  Alert,
  DeviceOverview,
  NetworkDeviceProfile,
  NetworkLinkState,
  NetworkOverview,
} from './types'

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

/** Raccordement de l'espace au réseau LoRaWAN. */
export function useTenantNetwork(tenantId: string) {
  return useQuery({
    queryKey: ['tenant-network', tenantId],
    queryFn: () => api<NetworkLinkState>(`/tenants/${tenantId}/network`),
  })
}

/** Profils d'objets utilisables par l'espace (espace raccordé seulement). */
export function useDeviceProfiles(tenantId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['tenant-network', tenantId, 'profiles'],
    queryFn: () => api<NetworkDeviceProfile[]>(`/tenants/${tenantId}/network/device-profiles`),
    enabled,
  })
}

/** Clé OTAA aléatoire de 128 bits, en hexadécimal. */
export function randomAppKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}
