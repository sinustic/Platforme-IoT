import { IsEmail, IsJWT, IsString, Length } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @Length(1, 200)
  password: string;
}

export class SecondFactorLoginDto {
  /** Jeton intermédiaire renvoyé par `POST /auth/login`. */
  @IsJWT()
  mfaToken: string;

  /** Code à 6 chiffres de l'application, ou code de secours `xxxx-xxxx`. */
  @IsString()
  @Length(6, 20)
  code: string;
}

export class TwoFactorCodeDto {
  /** Code à 6 chiffres de l'application d'authentification. */
  @IsString()
  @Length(6, 20)
  code: string;
}

export class TwoFactorDisableDto extends TwoFactorCodeDto {
  @IsString()
  @Length(1, 200)
  password: string;
}
