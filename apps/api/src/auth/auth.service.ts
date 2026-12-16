import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { open, seal } from '../sms/secret-box.js';
import type { JwtPayload } from './auth.guard.js';
import { adminMfaRequired, isAdminAccount } from './mfa-policy.js';
import { hashPassword, verifyPassword } from './password.js';
import type { UserPrincipal } from './principal.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUri,
  verifyTotp,
} from './totp.js';

/** Durée de validité de l'étape intermédiaire « code de double authentification ». */
const MFA_TOKEN_TTL = '5m';
/** Codes faux tolérés par étape intermédiaire avant de devoir se reconnecter. */
const MFA_MAX_ATTEMPTS = 5;

export interface RequestMeta {
  ip?: string | null;
}

@Injectable()
export class AuthService {
  /** Échecs de code par jeton intermédiaire (clé : signature du jeton). */
  private readonly mfaFailures = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Première étape de connexion. Sans double authentification : le jeton.
   * Avec : un jeton intermédiaire de 5 min à échanger avec le code
   * sur `POST /auth/login/2fa`.
   */
  async login(email: string, password: string, meta: RequestMeta = {}) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    // Même réponse, et même durée de calcul, que le compte existe ou non.
    const valid = await verifyPassword(
      password,
      user?.passwordHash ?? (await this.dummyHash()),
    );
    if (!user || !valid) {
      await this.audit.record({
        actor: user
          ? { type: 'user', id: user.id, label: user.email }
          : { type: 'anonymous', label: email.toLowerCase().slice(0, 200) },
        action: 'auth.login',
        status: 401,
        ip: meta.ip,
      });
      throw new UnauthorizedException('e-mail ou mot de passe incorrect');
    }
    if (user.totpEnabledAt) {
      const mfaToken = await this.jwt.signAsync(
        { sub: user.id, typ: 'mfa' } satisfies JwtPayload,
        { expiresIn: MFA_TOKEN_TTL, jwtid: randomUUID() },
      );
      return { mfaRequired: true as const, mfaToken, expiresIn: MFA_TOKEN_TTL };
    }
    await this.audit.record({
      actor: { type: 'user', id: user.id, label: user.email },
      action: 'auth.login',
      status: 200,
      ip: meta.ip,
    });
    return this.issue(user.id);
  }

  /** Seconde étape : code de l'application d'authentification ou code de secours. */
  async loginSecondFactor(
    mfaToken: string,
    code: string,
    meta: RequestMeta = {},
  ) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(mfaToken);
    } catch {
      throw new UnauthorizedException(
        'étape de connexion expirée, reconnectez-vous',
      );
    }
    if (payload.typ !== 'mfa')
      throw new UnauthorizedException('jeton inattendu');
    const key = payload.jti ?? mfaToken;
    if ((this.mfaFailures.get(key) ?? 0) >= MFA_MAX_ATTEMPTS) {
      throw new UnauthorizedException(
        'étape de connexion déjà utilisée ou trop de codes erronés, reconnectez-vous',
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user?.totpEnabledAt || !user.totpSecret)
      throw new UnauthorizedException('double authentification inactive');

    const actor = { type: 'user' as const, id: user.id, label: user.email };
    const method = await this.consumeCode(user, code);
    if (!method) {
      const failures = (this.mfaFailures.get(key) ?? 0) + 1;
      this.mfaFailures.set(key, failures);
      setTimeout(() => this.mfaFailures.delete(key), 6 * 60_000).unref();
      await this.audit.record({
        actor,
        action: 'auth.login.2fa',
        status: 401,
        ip: meta.ip,
      });
      throw new UnauthorizedException('code incorrect');
    }
    // Jeton intermédiaire à usage unique.
    this.mfaFailures.set(key, MFA_MAX_ATTEMPTS);
    setTimeout(() => this.mfaFailures.delete(key), 6 * 60_000).unref();
    await this.audit.record({
      actor,
      action: 'auth.login',
      status: 200,
      ip: meta.ip,
      details: { secondFactor: method },
    });
    return this.issue(user.id);
  }

  /** Le compte et ses espaces, sous-espaces hérités du parent compris. */
  async me(principal: UserPrincipal) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId },
    });
    const tenants = await this.prisma.tenant.findMany({
      where: { id: { in: [...principal.roles.keys()] } },
      select: { id: true, slug: true, name: true, parentId: true },
      orderBy: { name: 'asc' },
    });
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      isSuperAdmin: user.isSuperAdmin,
      mfaEnabled: !!user.totpEnabledAt,
      mfaRequired: adminMfaRequired() && isAdminAccount(principal),
      tenants: tenants.map((t) => ({
        ...t,
        role: principal.roles.get(t.id)!,
      })),
    };
  }

  // --- Double authentification du compte connecté ---

  async twoFactorStatus(principal: UserPrincipal) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId },
    });
    return {
      enabled: !!user.totpEnabledAt,
      enabledAt: user.totpEnabledAt,
      recoveryCodesLeft: user.recoveryCodes.length,
      required: adminMfaRequired() && isAdminAccount(principal),
    };
  }

  /** Prépare un secret (pas encore actif) à scanner dans l'application. */
  async twoFactorSetup(principal: UserPrincipal) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId },
    });
    if (user.totpEnabledAt)
      throw new ConflictException('la double authentification est déjà active');
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpSecret: seal(secret), totpLastStep: null },
    });
    return { secret, otpauthUri: otpauthUri(secret, user.email) };
  }

  /** Active la double authentification avec un premier code ; renvoie les codes de secours. */
  async twoFactorEnable(
    principal: UserPrincipal,
    code: string,
    meta: RequestMeta = {},
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId },
    });
    if (user.totpEnabledAt)
      throw new ConflictException('la double authentification est déjà active');
    if (!user.totpSecret)
      throw new BadRequestException(
        'commencez par préparer la double authentification',
      );
    const step = verifyTotp(open(user.totpSecret), code);
    if (step === null) throw new BadRequestException('code incorrect');
    const codes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        totpEnabledAt: new Date(),
        totpLastStep: step,
        recoveryCodes: codes.map(hashRecoveryCode),
      },
    });
    await this.audit.record({
      actor: { type: 'user', id: user.id, label: user.email },
      action: 'auth.2fa.enable',
      status: 200,
      ip: meta.ip,
    });
    return { recoveryCodes: codes };
  }

  /** Remplace les codes de secours (code de l'application exigé). */
  async regenerateRecoveryCodes(
    principal: UserPrincipal,
    code: string,
    meta: RequestMeta = {},
  ) {
    const user = await this.requireEnabled(principal.userId);
    if ((await this.consumeCode(user, code, false)) === null)
      throw new BadRequestException('code incorrect');
    const codes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { recoveryCodes: codes.map(hashRecoveryCode) },
    });
    await this.audit.record({
      actor: { type: 'user', id: user.id, label: user.email },
      action: 'auth.2fa.recovery-codes',
      status: 200,
      ip: meta.ip,
    });
    return { recoveryCodes: codes };
  }

  /** Désactive la double authentification (mot de passe et code exigés). */
  async twoFactorDisable(
    principal: UserPrincipal,
    password: string,
    code: string,
    meta: RequestMeta = {},
  ) {
    const user = await this.requireEnabled(principal.userId);
    if (adminMfaRequired() && isAdminAccount(principal))
      throw new ForbiddenException(
        'la double authentification est obligatoire pour les administrateurs',
      );
    if (!(await verifyPassword(password, user.passwordHash)))
      throw new BadRequestException('mot de passe incorrect');
    if ((await this.consumeCode(user, code)) === null)
      throw new BadRequestException('code incorrect');
    await this.clearTwoFactor(user.id);
    await this.audit.record({
      actor: { type: 'user', id: user.id, label: user.email },
      action: 'auth.2fa.disable',
      status: 200,
      ip: meta.ip,
    });
  }

  /** Super-admin : retire la double authentification d'un compte (téléphone et codes perdus). */
  async twoFactorReset(
    by: UserPrincipal,
    userId: string,
    meta: RequestMeta = {},
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('compte introuvable');
    await this.clearTwoFactor(user.id);
    await this.audit.record({
      actor: { type: 'user', id: by.userId, label: by.email },
      action: 'auth.2fa.reset',
      targetId: user.id,
      status: 200,
      ip: meta.ip,
      details: { email: user.email },
    });
  }

  private async clearTwoFactor(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        totpSecret: null,
        totpEnabledAt: null,
        totpLastStep: null,
        recoveryCodes: [],
      },
    });
  }

  private async requireEnabled(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (!user.totpEnabledAt || !user.totpSecret)
      throw new BadRequestException(
        'la double authentification n’est pas active',
      );
    return user;
  }

  /**
   * Vérifie un code de l'application (anti-rejeu) ou, si permis, un code de
   * secours (consommé). Renvoie la méthode reconnue, ou null.
   */
  private async consumeCode(
    user: {
      id: string;
      totpSecret: string | null;
      totpLastStep: number | null;
      recoveryCodes: string[];
    },
    code: string,
    allowRecovery = true,
  ): Promise<'totp' | 'recovery' | null> {
    const step = verifyTotp(open(user.totpSecret!), code, user.totpLastStep);
    if (step !== null) {
      // Mise à jour conditionnelle : deux requêtes simultanées avec le même code n'en font passer qu'une.
      const { count } = await this.prisma.user.updateMany({
        where: {
          id: user.id,
          OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
        },
        data: { totpLastStep: step },
      });
      return count ? 'totp' : null;
    }
    if (!allowRecovery) return null;
    const hash = hashRecoveryCode(code);
    if (!user.recoveryCodes.includes(hash)) return null;
    const { count } = await this.prisma.user.updateMany({
      where: { id: user.id, recoveryCodes: { has: hash } },
      data: { recoveryCodes: user.recoveryCodes.filter((h) => h !== hash) },
    });
    return count ? 'recovery' : null;
  }

  private async issue(userId: string) {
    const accessToken = await this.jwt.signAsync({ sub: userId });
    return { accessToken, tokenType: 'Bearer', expiresIn: this.expiresIn() };
  }

  private dummy?: Promise<string>;
  private dummyHash(): Promise<string> {
    return (this.dummy ??= hashPassword('compte-inexistant'));
  }

  expiresIn(): string {
    return process.env.JWT_EXPIRES_IN ?? '12h';
  }
}
