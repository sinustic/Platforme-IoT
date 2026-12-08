import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';

const API_URL = /^(https?:\/\/)?[A-Za-z0-9.-]+(:\d{1,5})?\/?$/;

export class CreateNetworkServerDto {
  /** Nom affiché, ex. « Réseau central » ou « Laboratoire ». */
  @IsString()
  @Length(2, 80)
  name: string;

  /** API gRPC de ChirpStack : `hôte:port`, préfixé de `https://` pour TLS. */
  @Matches(API_URL, {
    message: 'apiUrl : hôte:port attendu (https:// pour TLS)',
  })
  apiUrl: string;

  /** Clé d'API administrateur créée dans ChirpStack (API keys). */
  @IsString()
  @Length(20, 2000)
  apiToken: string;

  /** Serveur proposé par défaut et source de la supervision des passerelles. */
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateNetworkServerDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsOptional()
  @Matches(API_URL, {
    message: 'apiUrl : hôte:port attendu (https:// pour TLS)',
  })
  apiUrl?: string;

  /** Absent : la clé enregistrée est conservée. */
  @IsOptional()
  @IsString()
  @Length(20, 2000)
  apiToken?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class LinkTenantDto {
  /** Serveur réseau ; absent : le serveur par défaut. Ignoré pour un sous-espace. */
  @IsOptional()
  @IsUUID()
  networkServerId?: string;
}
