import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { NetworkService, PERIODS, type Period } from './network.service.js';

class PeriodQuery {
  @IsOptional()
  @IsIn(Object.keys(PERIODS))
  period?: Period;
}

class IncidentsQuery {
  @IsOptional()
  @IsIn(['open', 'all'])
  status?: 'open' | 'all';
}

/** Supervision du réseau : réservée aux opérateurs de la plateforme. */
@ApiTags('Réseau')
@Controller('network')
export class NetworkController {
  constructor(
    private readonly network: NetworkService,
    private readonly access: AccessService,
  ) {}

  @Get('gateways')
  list(@CurrentPrincipal() p: Principal) {
    this.access.assertSuperAdmin(p);
    return this.network.list();
  }

  @Get('gateways/:id')
  get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    this.access.assertSuperAdmin(p);
    return this.network.get(id);
  }

  @Get('gateways/:id/radio')
  radio(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Query() q: PeriodQuery,
  ) {
    this.access.assertSuperAdmin(p);
    return this.network.radio(id, q.period ?? '24h');
  }

  @Get('gateways/:id/traffic')
  traffic(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Query() q: PeriodQuery,
  ) {
    this.access.assertSuperAdmin(p);
    return this.network.traffic(id, q.period ?? '24h');
  }

  @Get('incidents')
  incidents(@CurrentPrincipal() p: Principal, @Query() q: IncidentsQuery) {
    this.access.assertSuperAdmin(p);
    return this.network.incidents(q.status === 'open');
  }

  /** Synchronisation immédiate, sans attendre la minute suivante. */
  @Post('sync')
  @HttpCode(200)
  sync(@CurrentPrincipal() p: Principal) {
    this.access.assertSuperAdmin(p);
    return this.network.sync();
  }
}
