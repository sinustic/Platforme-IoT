import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export const PLAN_CODES = ['EDUCATION', 'STARTUP', 'ENTERPRISE'] as const;
export type PlanCodeValue = (typeof PLAN_CODES)[number];

const AMOUNT_MAX = 100_000_000;

/** Modifie la grille d'une offre. Montants entiers en FCFA. */
export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @Length(2, 60)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(0, 300)
  description?: string;

  /**
   * `ACTIVE` : un objet est facturé s'il a envoyé au moins un message dans le mois.
   * `REGISTERED` : tout objet enregistré et non désactivé par le client est facturé.
   */
  @IsOptional()
  @IsIn(['ACTIVE', 'REGISTERED'])
  billingMode?: 'ACTIVE' | 'REGISTERED';

  /** Prix par objet facturé et par mois (indicatif : 300). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(AMOUNT_MAX)
  pricePerDevice?: number;

  /** Forfait mensuel fixe. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(AMOUNT_MAX)
  monthlyFee?: number;

  /** SMS de la plateforme inclus chaque mois. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  smsIncluded?: number;

  /** Prix d'un SMS au-delà de ceux inclus. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(AMOUNT_MAX)
  smsPrice?: number;
}

/** Offre d'un espace principal ; null pour ne pas le facturer. */
export class SetTenantPlanDto {
  @ValidateIf((o: SetTenantPlanDto) => o.planCode !== null)
  @IsIn(PLAN_CODES)
  planCode: PlanCodeValue | null;
}

export class PeriodQuery {
  /** Mois `AAAA-MM` (UTC). Par défaut, le mois en cours. */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month : AAAA-MM attendu' })
  month?: string;
}

export class UsageExportQuery extends PeriodQuery {
  /** `semicolon` (défaut) pour Excel en français, `comma` pour un CSV standard. */
  @IsOptional()
  @IsIn(['comma', 'semicolon'])
  sep?: 'comma' | 'semicolon';
}
