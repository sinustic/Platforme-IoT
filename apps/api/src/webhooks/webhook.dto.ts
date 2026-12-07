import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export const WEBHOOK_EVENTS = ['measurement', 'alert'] as const;
export type WebhookEventKind = (typeof WEBHOOK_EVENTS)[number];

export class CreateWebhookDto {
  @IsString()
  @Length(2, 120)
  name: string;

  /** Adresse qui reçoit les envois (POST JSON). https:// obligatoire en production. */
  @IsString()
  @MaxLength(2000)
  url: string;

  /** `measurement` (chaque message reçu), `alert` (ouverture et fin des alertes). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(WEBHOOK_EVENTS, { each: true })
  events: WebhookEventKind[];

  /** Limite aux messages d'un objet. Absent : tous les objets du locataire. */
  @IsOptional()
  @IsUUID()
  deviceId?: string;
}

export class UpdateWebhookDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(WEBHOOK_EVENTS, { each: true })
  events?: WebhookEventKind[];

  /** null pour revenir à tous les objets. */
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsUUID()
  deviceId?: string | null;

  /** Réactiver remet le compteur d'échecs à zéro. */
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
