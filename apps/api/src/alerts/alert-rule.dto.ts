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
export const RULE_KINDS = ['THRESHOLD', 'SILENCE', 'RATE', 'STATE'] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

const PHONE = /^\+[1-9]\d{7,14}$/;
const PHONE_MESSAGE = 'numéro au format international attendu (+229…)';
const usesMeasurement = (o: { kind?: RuleKind }) =>
  o.kind === 'THRESHOLD' || o.kind === 'RATE' || o.kind === 'STATE';
const numeric = (o: { kind?: RuleKind }) =>
  o.kind === 'THRESHOLD' || o.kind === 'RATE';

/** Options communes à la création et à la modification. */
class RuleOptions {
  /** Borne haute des plages (between, outside). */
  @IsOptional()
  @IsNumber()
  thresholdHigh?: number;

  /** La condition doit durer ce délai avant l'alerte (0 : tout de suite), jusqu'à 24 h. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  durationMinutes?: number;

  /** Marge de retour à la normale, dans l'unité de la mesure. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  hysteresis?: number;

  /** Relance toutes les N minutes tant que personne ne prend l'alerte en charge ; null : pas de relance. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(5)
  @Max(1440)
  repeatMinutes?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxRepeats?: number;

  /** Numéros ajoutés aux relances (escalade). */
  @IsOptional()
  @ArrayMaxSize(10)
  @Matches(PHONE, { each: true, message: PHONE_MESSAGE })
  escalateSmsTo?: string[];

  /** Numéros au format international : +22901XXXXXXXX. */
  @IsOptional()
  @ArrayMaxSize(10)
  @Matches(PHONE, { each: true, message: PHONE_MESSAGE })
  smsTo?: string[];

  @IsOptional()
  @ArrayMaxSize(10)
  @IsEmail({}, { each: true })
  emailTo?: string[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class CreateAlertRuleDto extends RuleOptions {
  @IsString()
  @Length(2, 120)
  name: string;

  /** THRESHOLD seuil ou plage, RATE vitesse de variation, STATE état, SILENCE objet muet. */
  @IsIn(RULE_KINDS)
  kind: RuleKind;

  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: (typeof SEVERITIES)[number];

  /** Absent : tous les objets du locataire. */
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ValidateIf(usesMeasurement)
  @IsString()
  @Length(1, 120)
  measurement?: string;

  @ValidateIf(numeric)
  @IsIn(OPERATORS)
  operator?: Operator;

  /** Seuil, ou borne basse d'une plage ; pour une vitesse, variation par heure. */
  @ValidateIf(numeric)
  @IsNumber()
  threshold?: number;

  /** Vitesse : fenêtre de calcul, de 10 minutes à 24 h. */
  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'RATE')
  @IsInt()
  @Min(10)
  @Max(1440)
  windowMinutes?: number;

  /** État qui déclenche : true/false (allumé/éteint) ou un texte. */
  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'STATE')
  @IsString()
  @Length(1, 60)
  stateValue?: string;

  /** De 5 minutes à 30 jours. */
  @ValidateIf((o: CreateAlertRuleDto) => o.kind === 'SILENCE')
  @IsInt()
  @Min(5)
  @Max(43_200)
  silenceMinutes?: number;
}

/** Le type de règle, la mesure et l'objet visé ne changent pas : créer une autre règle. */
export class UpdateAlertRuleDto extends RuleOptions {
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
  @Min(10)
  @Max(1440)
  windowMinutes?: number;

  @IsOptional()
  @IsString()
  @Length(1, 60)
  stateValue?: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(43_200)
  silenceMinutes?: number;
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
