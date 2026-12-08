import {
  IsEmail,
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

export class CreateTenantDto {
  /** Identifiant court, en minuscules : `universite-abc`. */
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug : minuscules, chiffres et tirets uniquement',
  })
  @Length(2, 64)
  slug: string;

  @IsString()
  @Length(2, 120)
  name: string;
}

export const ROLES = ['ADMIN', 'OPERATOR', 'VIEWER'] as const;

export class AddMemberDto {
  @IsEmail()
  email: string;

  @IsIn(ROLES)
  role: (typeof ROLES)[number];

  /** Requis seulement si le compte n'existe pas encore. */
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  /** Requis seulement si le compte n'existe pas encore. */
  @IsOptional()
  @IsString()
  @Length(10, 200)
  password?: string;
}

export class CreateApiKeyDto {
  @IsString()
  @Length(2, 120)
  name: string;
}

export class CreateSubtenantDto {
  /** Identifiant court ; le serveur le préfixe par celui du parent (`universite-abc-` + `cours-iot`). */
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug : minuscules, chiffres et tirets uniquement',
  })
  @Length(2, 40)
  slug: string;

  @IsString()
  @Length(2, 120)
  name: string;

  /** Quota d'objets du sous-espace. Absent : limité seulement par le quota du parent. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxDevices?: number;
}

/**
 * Modification d'un espace. `name` : administrateur de l'espace. `maxDevices`
 * d'un sous-espace : administrateur du parent. Quotas d'un espace principal
 * (`maxDevices`, `maxSubtenants`, `smsQuotaMonthly`) : opérateur de la plateforme.
 * null = illimité.
 */
export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxDevices?: number | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxSubtenants?: number | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  smsQuotaMonthly?: number | null;
}
