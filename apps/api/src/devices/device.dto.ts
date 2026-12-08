import {
  IsBoolean,
  IsIn,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

export const DEVICE_SOURCES = ['chirpstack', 'direct'] as const;
export type DeviceSource = (typeof DEVICE_SOURCES)[number];

export class CreateDeviceDto {
  @IsString()
  @Length(1, 120)
  name: string;

  /** Connecteur qui reçoit les données de l'objet. */
  @IsIn(DEVICE_SOURCES)
  source: DeviceSource;

  /** DevEUI (chirpstack) ou identifiant libre (direct). */
  @Matches(/^[A-Za-z0-9._:-]{1,128}$/, { message: 'externalId mal formé' })
  externalId: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsUUID()
  profileId?: string;

  /** Position (WGS 84) ; null pour l'effacer. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLatitude()
  latitude?: number | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLongitude()
  longitude?: number | null;

  /** Données ouvertes : mesures, nom et position publiés sans authentification (/open). */
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /** Position (WGS 84) ; null pour l'effacer. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLatitude()
  latitude?: number | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsLongitude()
  longitude?: number | null;

  /** Données ouvertes : mesures, nom et position publiés sans authentification (/open). */
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}
