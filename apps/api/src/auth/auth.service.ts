import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashPassword, verifyPassword } from './password.js';
import type { UserPrincipal } from './principal.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    // Même réponse, et même durée de calcul, que le compte existe ou non.
    const valid = await verifyPassword(
      password,
      user?.passwordHash ?? (await this.dummyHash()),
    );
    if (!user || !valid) {
      throw new UnauthorizedException('e-mail ou mot de passe incorrect');
    }
    const accessToken = await this.jwt.signAsync({ sub: user.id });
    return { accessToken, tokenType: 'Bearer', expiresIn: this.expiresIn() };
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
      tenants: tenants.map((t) => ({
        ...t,
        role: principal.roles.get(t.id)!,
      })),
    };
  }

  private dummy?: Promise<string>;
  private dummyHash(): Promise<string> {
    return (this.dummy ??= hashPassword('compte-inexistant'));
  }

  expiresIn(): string {
    return process.env.JWT_EXPIRES_IN ?? '12h';
  }
}
