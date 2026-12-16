import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { TenantRole } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasRole, roleIn, type Principal } from './principal.js';

/**
 * Contrôle d'accès par locataire. Un principal sans accès au locataire reçoit
 * 404 (on ne révèle pas l'existence des données des autres), un principal
 * qui a accès mais un rôle insuffisant reçoit 403.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  assertTenant(principal: Principal, tenantId: string, min: TenantRole): void {
    if (roleIn(principal, tenantId) === null)
      throw new NotFoundException('locataire introuvable');
    if (!hasRole(principal, tenantId, min)) {
      throw new ForbiddenException(`rôle ${min} requis sur ce locataire`);
    }
  }

  assertSuperAdmin(principal: Principal): void {
    if (principal.kind !== 'user' || !principal.isSuperAdmin) {
      throw new ForbiddenException('réservé aux opérateurs de la plateforme');
    }
  }

  /** Les actions d'administration exigent un compte utilisateur, pas une clé API. */
  assertUser(principal: Principal): void {
    if (principal.kind !== 'user') {
      throw new ForbiddenException('réservé aux comptes utilisateur');
    }
  }

  /** Vérifie l'accès au locataire d'un objet et renvoie l'objet. */
  async assertDevice(principal: Principal, deviceId: string, min: TenantRole) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
    });
    if (!device || roleIn(principal, device.tenantId) === null) {
      throw new NotFoundException('objet introuvable');
    }
    this.assertTenant(principal, device.tenantId, min);
    return device;
  }

  /** Locataires visibles : `all` pour un super-admin. */
  visibleTenantIds(principal: Principal): string[] | 'all' {
    if (principal.kind === 'apiKey') return [principal.tenantId];
    if (principal.kind === 'client')
      return principal.scopes.includes('read') ? [principal.tenantId] : [];
    if (principal.isSuperAdmin) return 'all';
    return [...principal.roles.keys()];
  }
}
