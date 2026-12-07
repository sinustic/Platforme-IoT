import { IsString, Length, Matches } from 'class-validator';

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
