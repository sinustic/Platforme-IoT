import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { TestSmsDto, UpdateSmsSettingsDto } from './sms-settings.dto.js';
import { SmsSettingsService } from './sms-settings.service.js';

@ApiTags('SMS')
@Controller('tenants/:id/sms')
export class SmsSettingsController {
  constructor(
    private readonly settings: SmsSettingsService,
    private readonly access: AccessService,
  ) {}

  /** Réglages SMS de l'espace (secrets masqués) et consommation du mois. */
  @Get()
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.settings.get(id);
  }

  /** Choisit le compte de la plateforme ou un compte propre (Twilio, agrégateur HTTP). */
  @Put()
  update(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSmsSettingsDto,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.settings.update(id, dto);
  }

  /** Envoie un SMS d'essai (au plus un toutes les 30 secondes). */
  @Post('test')
  @HttpCode(200)
  test(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TestSmsDto,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.settings.test(id, dto.to);
  }
}
