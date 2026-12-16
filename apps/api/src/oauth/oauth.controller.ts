import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsString,
  Length,
} from 'class-validator';
import type { Request } from 'express';
import { NoAudit } from '../audit/audit.interceptor.js';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import {
  OAUTH_SCOPES,
  OAuthService,
  type OAuthScope,
} from './oauth.service.js';

export class CreateOAuthClientDto {
  @IsString()
  @Length(1, 120)
  name: string;

  /** `read` : lecture des objets, mesures et alertes ; `ingest` : envoi direct de mesures. */
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(OAUTH_SCOPES, { each: true })
  scopes: OAuthScope[];
}

/** Lit `Authorization: Basic base64(client_id:client_secret)` (RFC 6749 §2.3.1). */
function basicCredentials(req: Request): { id?: string; secret?: string } {
  const [scheme, value] = (req.header('authorization') ?? '').split(' ');
  if (scheme?.toLowerCase() !== 'basic' || !value) return {};
  const decoded = Buffer.from(value, 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return {};
  return {
    id: decodeURIComponent(decoded.slice(0, i)),
    secret: decodeURIComponent(decoded.slice(i + 1)),
  };
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/**
 * OAuth 2.0 pour les applications tierces (grant client credentials).
 * Gestion des clients : administrateur de l'espace, compte utilisateur.
 */
@ApiTags('OAuth2')
@Controller()
export class OAuthController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly access: AccessService,
  ) {}

  /**
   * Point de jeton OAuth 2.0. Corps `application/x-www-form-urlencoded` (ou JSON) :
   * `grant_type=client_credentials`, `scope` facultatif (`read ingest`), et les
   * identifiants du client en Basic ou dans le corps (`client_id`, `client_secret`).
   */
  @Public()
  @NoAudit()
  @Post('oauth/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  token(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const basic = basicCredentials(req);
    return this.oauth.token({
      grantType: str(body?.grant_type),
      clientId: basic.id ?? str(body?.client_id),
      clientSecret: basic.secret ?? str(body?.client_secret),
      scope: str(body?.scope),
      ip: req.ip,
    });
  }

  @Get('tenants/:tenantId/oauth-clients')
  list(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.oauth.list(tenantId);
  }

  /** Crée un client. La réponse contient `clientSecret`, affiché une seule fois. */
  @Post('tenants/:tenantId/oauth-clients')
  create(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: CreateOAuthClientDto,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    return this.oauth.create(tenantId, dto.name, dto.scopes);
  }

  /** Révoque un client : ses jetons en cours cessent aussitôt de fonctionner. */
  @Delete('tenants/:tenantId/oauth-clients/:clientId')
  @HttpCode(204)
  async revoke(
    @CurrentPrincipal() p: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('clientId', ParseUUIDPipe) id: string,
  ) {
    this.access.assertUser(p);
    this.access.assertTenant(p, tenantId, 'ADMIN');
    await this.oauth.revoke(tenantId, id);
  }
}
