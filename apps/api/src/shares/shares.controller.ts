import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateShareDto, UpdateShareDto } from './share.dto.js';
import { SharesService } from './shares.service.js';

/**
 * Tableaux de bord partagés de l'espace. Lecture : opérateur ; création,
 * modification, nouveau lien et suppression : administrateur. Comptes
 * utilisateur seulement.
 */
@ApiTags('Tableaux de bord partagés')
@Controller()
export class SharesController {
  constructor(
    private readonly shares: SharesService,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  private async share(p: Principal, id: string, admin: boolean) {
    this.access.assertUser(p);
    const share = await this.prisma.dashboardShare.findUnique({
      where: { id },
      select: { id: true, tenantId: true },
    });
    if (!share) throw new NotFoundException('partage introuvable');
    try {
      this.access.assertTenant(p, share.tenantId, admin ? 'ADMIN' : 'OPERATOR');
    } catch (e) {
      if (e instanceof NotFoundException)
        throw new NotFoundException('partage introuvable');
      throw e;
    }
    return share;
  }

  /** Tableaux partagés de l'espace, avec leur lien et leurs consultations. */
  @Get('tenants/:tenantId/shares')
  list(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'OPERATOR');
    return this.shares.list(tenantId);
  }

  /** Crée un tableau partagé ; `token` donne le lien `/partage/{token}`. */
  @Post('tenants/:tenantId/shares')
  create(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateShareDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.shares.create(
      tenantId,
      (p as Extract<Principal, { kind: 'user' }>).userId,
      dto,
    );
  }

  @Get('shares/:id')
  async get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.share(p, id, false);
    return this.shares.get(id);
  }

  @Patch('shares/:id')
  async update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShareDto,
  ) {
    return this.shares.update(await this.share(p, id, true), dto);
  }

  /** Nouveau lien ; l'ancien cesse aussitôt de fonctionner. */
  @Post('shares/:id/rotate-token')
  @HttpCode(200)
  async rotate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.share(p, id, true);
    return this.shares.rotateToken(id);
  }

  /** Supprime le partage : le lien cesse de fonctionner. */
  @Delete('shares/:id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.share(p, id, true);
    await this.prisma.dashboardShare.delete({ where: { id } });
  }
}
