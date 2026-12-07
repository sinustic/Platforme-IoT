import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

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
}

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
