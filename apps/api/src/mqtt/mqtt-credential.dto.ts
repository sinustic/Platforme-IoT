import { IsString, Length } from 'class-validator';

export class CreateMqttCredentialDto {
  /** Libellé : nom de la passerelle, du lot d'objets… */
  @IsString()
  @Length(2, 120)
  name: string;
}
