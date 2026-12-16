import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_TTL_MINUTES } from './commands.service.js';
import { MAX_PAYLOAD_BYTES, PARAM_TYPES, type ParamType } from './payload.js';

/** Paramètre numérique d'un modèle, codé en gros-boutiste après le début de la charge. */
export class CommandParamDto {
  /** Libellé montré à l'opérateur, ex. « Cadence de mesure ». */
  @IsString()
  @Length(1, 60)
  label: string;

  /** Unité affichée, ex. « min ». */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string | null;

  /** Codage : entier non signé (u8, u16, u32) ou signé (i8, i16, i32). */
  @IsIn(PARAM_TYPES)
  type: ParamType;

  @IsInt()
  min: number;

  @IsInt()
  max: number;
}

export class CommandTemplateDto {
  @IsString()
  @Length(1, 60)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  /** Port applicatif LoRaWAN, de 1 à 223. */
  @IsInt()
  @Min(1)
  @Max(223)
  fPort: number;

  /** Début de la charge en hexadécimal (ex. `01` pour « marche »). */
  @IsString()
  @MaxLength(MAX_PAYLOAD_BYTES * 3)
  payloadHex: string;

  /** L'objet doit accuser réception (LoRaWAN : downlink confirmé). */
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => CommandParamDto)
  param?: CommandParamDto | null;
}

/** Ordre à envoyer : un modèle (avec sa valeur) ou un ordre libre. */
export class SendCommandDto {
  @IsOptional()
  @IsUUID()
  templateId?: string;

  /** Valeur du paramètre du modèle. */
  @IsOptional()
  @IsNumber()
  value?: number;

  /** Ordre libre : port applicatif (1 à 223). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(223)
  fPort?: number;

  /** Ordre libre : charge en hexadécimal. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PAYLOAD_BYTES * 3)
  payloadHex?: string;

  /** Ordre libre : accusé de réception demandé (LoRaWAN). */
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;

  /** Durée de vie dans la file, en minutes (24 h par défaut, 7 jours au plus). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TTL_MINUTES)
  ttlMinutes?: number;
}

export class AckCommandDto {
  /** false : l'objet n'a pas pu exécuter l'ordre. */
  @IsOptional()
  @IsBoolean()
  ok?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  error?: string;
}

export class ListCommandsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
