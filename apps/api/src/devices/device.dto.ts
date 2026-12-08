import { Transform, Type } from 'class-transformer';

/** Identifiants et clés hexadécimaux : toujours en minuscules. */
const Lower = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  );
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';

const HEX16 = /^[0-9A-Fa-f]{16}$/;
const HEX32 = /^[0-9A-Fa-f]{32}$/;

/** Création d'un objet LoRaWAN (OTAA) dans le serveur réseau de l'espace. */
export class LorawanProvisionDto {
  /** Profil d'objet du serveur réseau (voir /tenants/:id/network/device-profiles). */
  @IsUUID()
  deviceProfileId: string;

  /** AppKey OTAA, 32 caractères hexadécimaux. Transmise au serveur réseau, jamais stockée par SinusIoT. */
  @Lower()
  @Matches(HEX32, { message: 'appKey : 32 caractères hexadécimaux attendus' })
  appKey: string;

  /** JoinEUI (AppEUI), 16 caractères hexadécimaux. Absent : 0000000000000000. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @Lower()
  @Matches(HEX16, { message: 'joinEui : 16 caractères hexadécimaux attendus' })
  joinEui?: string | null;
}

export class LorawanUpdateDto {
  @IsOptional()
  @IsUUID()
  deviceProfileId?: string;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @Lower()
  @Matches(HEX16, { message: 'joinEui : 16 caractères hexadécimaux attendus' })
  joinEui?: string | null;
}

export class LorawanKeyDto {
  @Lower()
  @Matches(HEX32, { message: 'appKey : 32 caractères hexadécimaux attendus' })
  appKey: string;
}

export class ImportLorawanDevicesDto {
  /** DevEUI des objets de l'application ChirpStack de l'espace à importer. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Matches(HEX16, {
    each: true,
    message: 'DevEUI : 16 caractères hexadécimaux attendus',
  })
  devEuis: string[];
}

export const DEVICE_SOURCES = ['chirpstack', 'lns', 'direct'] as const;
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

  /**
   * Objet LoRaWAN (source `chirpstack`) à créer aussi dans le serveur réseau de
   * l'espace raccordé. Absent : l'objet existe déjà dans le serveur réseau.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => LorawanProvisionDto)
  lorawan?: LorawanProvisionDto;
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

  /** Objet LoRaWAN géré par SinusIoT : profil et JoinEUI, reportés dans le serveur réseau. */
  @IsOptional()
  @ValidateNested()
  @Type(() => LorawanUpdateDto)
  lorawan?: LorawanUpdateDto;
}
