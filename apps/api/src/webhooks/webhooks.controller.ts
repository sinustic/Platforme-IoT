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
import type { TenantRole } from '../generated/prisma/client.js';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateWebhookDto, UpdateWebhookDto } from './webhook.dto.js';
import { WebhooksService } from './webhooks.service.js';

/**
 * Webhooks du locataire. Lecture, test et relance : opérateur ; création,
 * modification, suppression et secret : administrateur. Comptes utilisateur seulement.
 */
@ApiTags('Webhooks')
@Controller()
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  private async hook(p: Principal, id: string, min: TenantRole) {
    this.access.assertUser(p);
    const hook = await this.prisma.webhook.findUnique({
      where: { id },
      select: { id: true, tenantId: true },
    });
    if (!hook) throw new NotFoundException('webhook introuvable');
    try {
      this.access.assertTenant(p, hook.tenantId, min);
    } catch (e) {
      if (e instanceof NotFoundException)
        throw new NotFoundException('webhook introuvable');
      throw e;
    }
    return hook;
  }

  /** Webhooks du locataire. */
  @Get('tenants/:tenantId/webhooks')
  list(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'OPERATOR');
    return this.webhooks.list(tenantId);
  }

  /** Crée un webhook. La réponse contient le secret de signature, affiché une seule fois. */
  @Post('tenants/:tenantId/webhooks')
  create(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateWebhookDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.webhooks.create(tenantId, dto);
  }

  @Get('webhooks/:id')
  async get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.hook(p, id, 'OPERATOR');
    return this.webhooks.get(id);
  }

  @Patch('webhooks/:id')
  async update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookDto,
  ) {
    return this.webhooks.update(await this.hook(p, id, 'ADMIN'), dto);
  }

  @Delete('webhooks/:id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.hook(p, id, 'ADMIN');
    await this.prisma.webhook.delete({ where: { id } });
  }

  /** Nouveau secret de signature ; l'ancien cesse aussitôt d'être utilisé. */
  @Post('webhooks/:id/rotate-secret')
  @HttpCode(200)
  async rotate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.hook(p, id, 'ADMIN');
    return this.webhooks.rotateSecret(id);
  }

  /** Envoie un événement `webhook.test`. */
  @Post('webhooks/:id/test')
  @HttpCode(202)
  async test(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.hook(p, id, 'OPERATOR');
    return this.webhooks.test(id);
  }

  /** 50 derniers envois, avec leur résultat. */
  @Get('webhooks/:id/deliveries')
  async deliveries(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.hook(p, id, 'OPERATOR');
    return this.webhooks.deliveries(id);
  }

  /** Relance un envoi (abandonné ou non). */
  @Post('webhooks/:id/deliveries/:deliveryId/retry')
  @HttpCode(202)
  async retry(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ) {
    await this.hook(p, id, 'OPERATOR');
    const d = await this.prisma.webhookDelivery.findFirst({
      where: { id: deliveryId, webhookId: id },
    });
    if (!d) throw new NotFoundException('envoi introuvable');
    return this.webhooks.retry(deliveryId);
  }
}
