import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/** Nombre maximal d'objets sur un tableau de bord partagé. */
export const MAX_SHARED_DEVICES = 200;

export class CreateShareDto {
  /** Titre affiché en tête du tableau de bord (ex. « Niveau des cours d'eau, commune de … »). */
  @IsString()
  @Length(2, 120)
  title: string;

  /** Texte d'accompagnement facultatif, affiché sous le titre. */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** Objets montrés, tous de l'espace. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SHARED_DEVICES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  deviceIds: string[];

  /** Grandeurs montrées (noms des mesures). Absent ou vide : toutes. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  measurements?: string[];

  /** Montre les alertes en cours des objets partagés (oui par défaut). */
  @IsOptional()
  @IsBoolean()
  showAlerts?: boolean;

  /** Date de fin du lien (ISO 8601). Absent : sans limite. */
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class UpdateShareDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  title?: string;

  /** null pour retirer le texte. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SHARED_DEVICES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  deviceIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  measurements?: string[];

  @IsOptional()
  @IsBoolean()
  showAlerts?: boolean;

  /** null : sans limite. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}
