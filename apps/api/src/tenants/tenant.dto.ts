import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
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
