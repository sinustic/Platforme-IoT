import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * Protège l'intégration HTTP de ChirpStack par un jeton partagé
 * (en-tête `Authorization: Bearer <INGEST_CHIRPSTACK_TOKEN>`, à déclarer
 * dans les en-têtes de l'intégration HTTP côté ChirpStack).
 * Sans jeton configuré, la route n'est ouverte qu'en développement.
 */
@Injectable()
export class ChirpstackTokenGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const expected = process.env.INGEST_CHIRPSTACK_TOKEN;
    if (!expected) {
      if (process.env.NODE_ENV === 'production') {
        throw new UnauthorizedException(
          'INGEST_CHIRPSTACK_TOKEN non configuré',
        );
      }
      return true;
    }
    const req = ctx.switchToHttp().getRequest<Request>();
    const [scheme, token] = (req.header('authorization') ?? '').split(' ');
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(expected);
    if (
      scheme !== 'Bearer' ||
      a.length !== b.length ||
      !timingSafeEqual(a, b)
    ) {
      throw new UnauthorizedException('jeton ChirpStack invalide');
    }
    return true;
  }
}
