import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import {
  AckCommandDto,
  CommandTemplateDto,
  ListCommandsQuery,
  SendCommandDto,
} from './command.dto.js';
import { CommandsService } from './commands.service.js';

/**
 * Ordres aux objets. Envoyer : opérateur (modèles) ou administrateur (ordre
 * libre) de l'espace, ou clé API de l'espace (intégrations). Lire
 * l'historique : tout membre. Les modèles se gèrent par l'administrateur.
 */
@ApiTags('Ordres')
@Controller()
export class CommandsController {
  constructor(
    private readonly commands: CommandsService,
    private readonly access: AccessService,
  ) {}

  // --- Modèles d'ordres ---

  @Get('tenants/:tenantId/command-templates')
  templates(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.commands.listTemplates(tenantId);
  }

  @Post('tenants/:tenantId/command-templates')
  createTemplate(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CommandTemplateDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.commands.createTemplate(tenantId, dto);
  }

  @Put('command-templates/:id')
  async updateTemplate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommandTemplateDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(
      p,
      await this.commands.templateTenant(id),
      'ADMIN',
    );
    return this.commands.updateTemplate(id, dto);
  }

  @Delete('command-templates/:id')
  @HttpCode(204)
  async deleteTemplate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(
      p,
      await this.commands.templateTenant(id),
      'ADMIN',
    );
    await this.commands.deleteTemplate(id);
  }

  // --- Ordres d'un objet ---

  /** Historique des ordres de l'objet, du plus récent au plus ancien. */
  @Get('devices/:id/commands')
  async list(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ListCommandsQuery,
  ) {
    await this.access.assertDevice(p, id, 'VIEWER');
    return this.commands.list(id, q.limit);
  }

  /**
   * Envoie un ordre : `templateId` (+ `value` si le modèle a un paramètre),
   * ou ordre libre avec `fPort` et `payloadHex`. L'ordre part dans la file
   * de l'objet ; suivre son état dans l'historique.
   */
  @Post('devices/:id/commands')
  async send(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendCommandDto,
  ) {
    const free = !dto.templateId;
    // Une clé API agit en lecteur ailleurs ; ici elle peut envoyer, pour
    // qu'une application cliente pilote ses objets.
    const device = await this.access.assertDevice(
      p,
      id,
      p.kind === 'apiKey' ? 'VIEWER' : free ? 'ADMIN' : 'OPERATOR',
    );
    return this.commands.send(device, dto, {
      userId: p.kind === 'user' ? p.userId : undefined,
      apiKeyId: p.kind === 'apiKey' ? p.keyId : undefined,
    });
  }

  /** Annule les ordres pas encore partis (vide la file de l'objet). */
  @Delete('devices/:id/commands/queue')
  async cancel(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const device = await this.access.assertDevice(
      p,
      id,
      p.kind === 'apiKey' ? 'VIEWER' : 'OPERATOR',
    );
    return this.commands.cancelPending(device);
  }

  @Get('commands/:id')
  async get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.access.assertDevice(
      p,
      await this.commands.deviceOf(id),
      'VIEWER',
    );
    return this.commands.get(id);
  }

  // --- Côté objet, en envoi direct sans MQTT ---

  /**
   * Ordres à exécuter par un objet en envoi direct, avec la clé API de son
   * espace. Un ordre reste servi tant que l'objet n'en a pas accusé réception.
   */
  @Get('devices/:id/commands/pending')
  async pending(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertKey(p);
    const device = await this.access.assertDevice(p, id, 'VIEWER');
    return this.commands.pendingFor(device);
  }

  /** Accusé de réception d'un objet en envoi direct (clé API). */
  @Post('devices/:id/commands/:commandId/ack')
  @HttpCode(200)
  async ack(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commandId', ParseUUIDPipe) commandId: string,
    @Body() dto: AckCommandDto,
  ) {
    this.assertKey(p);
    await this.access.assertDevice(p, id, 'VIEWER');
    const ok = await this.commands.acknowledge(
      id,
      commandId,
      dto.ok !== false,
      dto.error,
    );
    if (!ok) throw new NotFoundException('ordre introuvable ou déjà clos');
    return this.commands.get(commandId);
  }

  private assertKey(p: Principal) {
    if (p.kind !== 'apiKey')
      throw new ForbiddenException(
        'côté objet : utiliser la clé API de l’espace (X-API-Key)',
      );
  }
}
