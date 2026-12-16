import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { NoAudit } from '../audit/audit.interceptor.js';
import { AccessService } from './access.service.js';
import {
  LoginDto,
  SecondFactorLoginDto,
  TwoFactorCodeDto,
  TwoFactorDisableDto,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { AllowWithoutMfa, CurrentPrincipal, Public } from './decorators.js';
import type { Principal, UserPrincipal } from './principal.js';

function userOnly(principal: Principal): UserPrincipal {
  if (principal.kind !== 'user')
    throw new ForbiddenException('réservé aux comptes utilisateur');
  return principal;
}

/** Connexion et double authentification. Les événements sont tracés dans le journal d'audit. */
@ApiTags('Connexion')
@NoAudit()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly access: AccessService,
  ) {}

  /**
   * Connexion. Réponse : `{ accessToken, tokenType, expiresIn }`, ou, si la
   * double authentification est active, `{ mfaRequired: true, mfaToken, expiresIn }`.
   */
  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto.email, dto.password, { ip: req.ip });
  }

  /** Seconde étape : code de l'application ou code de secours → jeton. */
  @Public()
  @Post('login/2fa')
  @HttpCode(200)
  loginSecondFactor(@Body() dto: SecondFactorLoginDto, @Req() req: Request) {
    return this.auth.loginSecondFactor(dto.mfaToken, dto.code, { ip: req.ip });
  }

  @AllowWithoutMfa()
  @Get('me')
  me(@CurrentPrincipal() principal: Principal) {
    return this.auth.me(userOnly(principal));
  }

  /** État de la double authentification du compte connecté. */
  @AllowWithoutMfa()
  @Get('2fa')
  status(@CurrentPrincipal() principal: Principal) {
    return this.auth.twoFactorStatus(userOnly(principal));
  }

  /** Prépare un secret : `{ secret, otpauthUri }` à scanner (QR code). */
  @AllowWithoutMfa()
  @Post('2fa/setup')
  @HttpCode(200)
  setup(@CurrentPrincipal() principal: Principal) {
    return this.auth.twoFactorSetup(userOnly(principal));
  }

  /** Active avec un premier code ; renvoie 10 codes de secours, affichés une seule fois. */
  @AllowWithoutMfa()
  @Post('2fa/enable')
  @HttpCode(200)
  enable(
    @CurrentPrincipal() principal: Principal,
    @Body() dto: TwoFactorCodeDto,
    @Req() req: Request,
  ) {
    return this.auth.twoFactorEnable(userOnly(principal), dto.code, {
      ip: req.ip,
    });
  }

  /** Nouveaux codes de secours (les anciens ne marchent plus). */
  @Post('2fa/recovery-codes')
  @HttpCode(200)
  recoveryCodes(
    @CurrentPrincipal() principal: Principal,
    @Body() dto: TwoFactorCodeDto,
    @Req() req: Request,
  ) {
    return this.auth.regenerateRecoveryCodes(userOnly(principal), dto.code, {
      ip: req.ip,
    });
  }

  /** Désactive (impossible pour un administrateur quand elle est obligatoire). */
  @Post('2fa/disable')
  @HttpCode(204)
  async disable(
    @CurrentPrincipal() principal: Principal,
    @Body() dto: TwoFactorDisableDto,
    @Req() req: Request,
  ) {
    await this.auth.twoFactorDisable(
      userOnly(principal),
      dto.password,
      dto.code,
      {
        ip: req.ip,
      },
    );
  }

  /** Super-admin : retire la double authentification d'un compte qui a perdu son téléphone et ses codes. */
  @Post('users/:userId/2fa/reset')
  @HttpCode(204)
  async reset(
    @CurrentPrincipal() principal: Principal,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: Request,
  ) {
    this.access.assertSuperAdmin(principal);
    await this.auth.twoFactorReset(userOnly(principal), userId, { ip: req.ip });
  }
}
