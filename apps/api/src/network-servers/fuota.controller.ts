import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { FUOTA_MAX_BYTES, FuotaService } from './fuota.service.js';

/** Liste envoyée en formulaire : JSON (`["a","b"]`) ou valeurs séparées par des virgules. */
function toList({ value }: { value: unknown }): unknown {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return value;
  const v = value.trim();
  if (v.startsWith('[')) {
    try {
      return JSON.parse(v) as unknown;
    } catch {
      return value;
    }
  }
  return v === '' ? [] : v.split(',').map((s) => s.trim());
}

class CreateFuotaDto {
  @IsString()
  @Length(1, 100)
  name: string;

  /** Profil d'objet commun aux objets visés ; il doit activer TS004 et TS005. */
  @IsUUID()
  deviceProfileId: string;

  /** Objets SinusIoT de l'espace à mettre à jour. */
  @Transform(toList)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  deviceIds: string[];

  /** Classe du groupe multicast : C (par défaut) ou B. */
  @IsOptional()
  @IsIn(['C', 'B'])
  multicastClass?: 'C' | 'B';

  /** Fragments de redondance, en % : de quoi compenser les pertes radio. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? Number(value) : value,
  )
  @IsInt()
  @Min(0)
  @Max(100)
  redundancyPercent?: number;
}

interface UploadedFirmware {
  originalname: string;
  buffer: Buffer;
  size: number;
}

/** Mises à jour du micrologiciel par radio : administrateur de l'espace. */
@ApiTags('Objets LoRaWAN')
@Controller()
export class FuotaController {
  constructor(
    private readonly fuota: FuotaService,
    private readonly access: AccessService,
  ) {}

  @Get('tenants/:tenantId/fuota')
  list(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.fuota.list(tenantId);
  }

  /** Profils d'objets de l'espace qui activent la mise à jour par radio. */
  @Get('tenants/:tenantId/fuota/profiles')
  profiles(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertTenant(p, tenantId, 'VIEWER');
    return this.fuota.profiles(tenantId);
  }

  /**
   * Prépare une campagne (formulaire multipart : champ `firmware` pour le
   * fichier). Elle est créée dans le serveur réseau, sans démarrer.
   */
  @Post('tenants/:tenantId/fuota')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['firmware', 'name', 'deviceProfileId', 'deviceIds'],
      properties: {
        firmware: { type: 'string', format: 'binary' },
        name: { type: 'string' },
        deviceProfileId: { type: 'string', format: 'uuid' },
        deviceIds: {
          type: 'string',
          description: 'liste JSON ou séparée par des virgules',
        },
        multicastClass: { type: 'string', enum: ['C', 'B'] },
        redundancyPercent: { type: 'integer', minimum: 0, maximum: 100 },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('firmware', {
      limits: { fileSize: FUOTA_MAX_BYTES, files: 1 },
    }),
  )
  create(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateFuotaDto,
    @UploadedFile() file: UploadedFirmware | undefined,
  ) {
    this.access.assertTenant(p, tenantId, 'ADMIN');
    if (!file)
      throw new BadRequestException(
        'fichier du micrologiciel manquant (champ firmware)',
      );
    return this.fuota.create(
      tenantId,
      {
        name: dto.name,
        deviceProfileId: dto.deviceProfileId,
        deviceIds: dto.deviceIds,
        multicastClass: dto.multicastClass ?? 'C',
        redundancyPercent: dto.redundancyPercent ?? 20,
        firmware: { name: file.originalname, data: file.buffer },
      },
      p.kind === 'user' ? p.userId : undefined,
    );
  }

  @Get('fuota/:id')
  async get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, await this.fuota.tenantOf(id), 'VIEWER');
    return this.fuota.get(id);
  }

  @Post('fuota/:id/start')
  @HttpCode(200)
  async start(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, await this.fuota.tenantOf(id), 'ADMIN');
    return this.fuota.start(id);
  }

  @Delete('fuota/:id')
  @HttpCode(204)
  async remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.access.assertTenant(p, await this.fuota.tenantOf(id), 'ADMIN');
    await this.fuota.remove(id);
  }
}
