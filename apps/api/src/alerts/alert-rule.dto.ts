import {
  ArrayMaxSize,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { OPERATORS, type Operator } from './conditions.js';

export const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;

export class CreateAlertRuleDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @IsIn(['THRESHOLD', 'SILENCE'])
  kind: 'THRESHOLD' | 'SILENCE';

  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: (typeof SEVERITIES)[number];

  /** Absent : tous les objets du locataire. */
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'THRESHOLD')
  @IsString()
  @Length(1, 120)
  measurement?: string;

  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'THRESHOLD')
  @IsIn(OPERATORS)
  operator?: Operator;

  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'THRESHOLD')
  @IsNumber()
  threshold?: number;

  /** De 5 minutes à 30 jours. */
  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'SILENCE')
  @IsInt()
  @Min(5)
  @Max(43_200)
  silenceMinutes?: number;

  /** Numéros au format international : +22901XXXXXXXX. */
  @IsOptional()
  @ArrayMaxSize(10)
  @Matches(/^\+[1-9]\d{7,14}$/, {
    each: true,
    message: 'numéro au format international attendu (+229…)',
  })
  smsTo?: string[];

  @IsOptional()
  @ArrayMaxSize(10)
  @IsEmail({}, { each: true })
  emailTo?: string[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

/** Le type de règle et l'objet visé ne changent pas : créer une autre règle. */
export class UpdateAlertRuleDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: (typeof SEVERITIES)[number];

  @IsOptional()
  @IsIn(OPERATORS)
  operator?: Operator;

  @IsOptional()
  @IsNumber()
  threshold?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(43_200)
  silenceMinutes?: number;

  @IsOptional()
  @ArrayMaxSize(10)
  @Matches(/^\+[1-9]\d{7,14}$/, {
    each: true,
    message: 'numéro au format international attendu (+229…)',
  })
  smsTo?: string[];

  @IsOptional()
  @ArrayMaxSize(10)
  @IsEmail({}, { each: true })
  emailTo?: string[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class AlertsQuery {
  /** active (ouvertes et acquittées, par défaut), resolved ou all. */
  @IsOptional()
  @IsIn(['active', 'resolved', 'all'])
  status?: 'active' | 'resolved' | 'all';

  @IsOptional()
  @IsUUID()
  deviceId?: string;
}
