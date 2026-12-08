import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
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

class UpdateGatewayDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @Length(0, 500)
  description?: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLatitude()
  latitude?: number | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLongitude()
  longitude?: number | null;

  /** Altitude de l'antenne, en mètres. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsNumber()
  @Min(-500)
  @Max(9000)
  altitude?: number | null;
}

class CreateGatewayDto extends UpdateGatewayDto {
  /** EUI de la passerelle, 16 caractères hexadécimaux. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @Matches(/^[0-9a-f]{16}$/, {
    message: 'EUI de passerelle : 16 caractères hexadécimaux attendus',
  })
  id: string;

  @IsString()
  @Length(1, 100)
  declare name: string;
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

  /** Crée la passerelle dans le serveur réseau par défaut. */
  @Post('gateways')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateGatewayDto) {
    this.access.assertSuperAdmin(p);
    return this.network.createGateway(dto);
  }

  @Patch('gateways/:id')
  update(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() dto: UpdateGatewayDto,
  ) {
    this.access.assertSuperAdmin(p);
    return this.network.updateGateway(id, dto);
  }

  @Delete('gateways/:id')
  @HttpCode(204)
  async remove(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    this.access.assertSuperAdmin(p);
    await this.network.deleteGateway(id);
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
