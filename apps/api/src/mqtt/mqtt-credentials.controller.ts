import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { CreateMqttCredentialDto } from './mqtt-credential.dto.js';
import { MqttCredentialsService } from './mqtt-credentials.service.js';

@ApiTags('Comptes MQTT')
@Controller('tenants/:id/mqtt-credentials')
export class MqttCredentialsController {
  constructor(
    private readonly credentials: MqttCredentialsService,
    private readonly access: AccessService,
  ) {}

  @Post()
  create(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMqttCredentialDto,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.credentials.create(id, dto.name);
  }

  @Get()
  list(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    return this.credentials.list(id);
  }

  @Delete(':credentialId')
  @HttpCode(204)
  revoke(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
  ) {
    this.access.assertTenant(p, id, 'ADMIN');
    this.access.assertUser(p);
    return this.credentials.revoke(id, credentialId);
  }
}
