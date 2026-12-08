import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/**
 * Réglages SMS d'un locataire. En mode `OWN`, les champs du fournisseur
 * choisi sont requis ; un secret omis (authToken, headerValue) garde sa
 * valeur précédente.
 */
export class UpdateSmsSettingsDto {
  /** `PLATFORM` : compte de la plateforme, dans la limite du quota. `OWN` : compte du locataire. */
  @IsIn(['PLATFORM', 'OWN'])
  mode: 'PLATFORM' | 'OWN';

  /** `twilio` ou `http` (agrégateur générique : MTN, Moov, Orange…). */
  @ValidateIf((o: UpdateSmsSettingsDto) => o.mode === 'OWN')
  @IsIn(['twilio', 'http'])
  provider?: 'twilio' | 'http';

  @ValidateIf(
    (o: UpdateSmsSettingsDto) => o.mode === 'OWN' && o.provider === 'twilio',
  )
  @IsString()
  @Length(10, 64)
  accountSid?: string;

  @IsOptional()
  @IsString()
  @Length(8, 200)
  authToken?: string;

  /** Expéditeur : numéro ou nom court. */
  @ValidateIf(
    (o: UpdateSmsSettingsDto) =>
      o.provider === 'twilio' || o.from !== undefined,
  )
  @IsString()
  @Length(2, 32)
  from?: string;

  /** Adresse de l'agrégateur (POST). https:// obligatoire en production. */
  @ValidateIf(
    (o: UpdateSmsSettingsDto) => o.mode === 'OWN' && o.provider === 'http',
  )
  @IsString()
  @MaxLength(2000)
  url?: string;

  /** En-tête d'authentification, ex. `Authorization` ou `X-Api-Key`. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{1,64}$/)
  headerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  headerValue?: string;

  @ValidateIf(
    (o: UpdateSmsSettingsDto) => o.mode === 'OWN' && o.provider === 'http',
  )
  @IsIn(['json', 'form'])
  contentType?: 'json' | 'form';

  /** Modèle du corps ; {{to}}, {{text}} et {{from}} sont remplacés. */
  @ValidateIf(
    (o: UpdateSmsSettingsDto) => o.mode === 'OWN' && o.provider === 'http',
  )
  @IsString()
  @Length(5, 2000)
  body?: string;
}

export class TestSmsDto {
  /** Numéro au format international, ex. +22901000000. */
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'numéro au format international attendu (+229…)',
  })
  to: string;
}
