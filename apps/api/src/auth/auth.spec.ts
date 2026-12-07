import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { API_KEY_PREFIX, generateApiKey, hashApiKey } from './api-key.util.js';
import { ChirpstackTokenGuard } from './chirpstack-token.guard.js';
import { hashPassword, verifyPassword } from './password.js';
import { hasRole, roleIn, type Principal } from './principal.js';

describe('mots de passe', () => {
  it('vérifie le bon mot de passe et refuse les autres', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored).toMatch(/^scrypt\$/);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('mauvais', stored)).toBe(false);
    expect(await verifyPassword('x', 'format-inconnu')).toBe(false);
  });

  it('sale chaque empreinte', async () => {
    expect(await hashPassword('même')).not.toBe(await hashPassword('même'));
  });
});

describe('clés API', () => {
  it("ne stocke que l'empreinte et un préfixe lisible", () => {
    const { key, prefix, keyHash } = generateApiKey();
    expect(key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(key.startsWith(prefix)).toBe(true);
    expect(prefix).toHaveLength(12);
    expect(keyHash).toBe(hashApiKey(key));
    expect(keyHash).not.toContain(key);
    expect(generateApiKey().key).not.toBe(key);
  });
});

describe('rôles', () => {
  const user = (
    roles: [string, 'ADMIN' | 'OPERATOR' | 'VIEWER'][],
    isSuperAdmin = false,
  ): Principal => ({
    kind: 'user',
    userId: 'u',
    email: 'u@x',
    isSuperAdmin,
    roles: new Map(roles),
  });

  it('donne au rôle supérieur les droits des rôles inférieurs', () => {
    const p = user([['t1', 'OPERATOR']]);
    expect(hasRole(p, 't1', 'VIEWER')).toBe(true);
    expect(hasRole(p, 't1', 'OPERATOR')).toBe(true);
    expect(hasRole(p, 't1', 'ADMIN')).toBe(false);
    expect(roleIn(p, 't2')).toBeNull();
  });

  it('donne ADMIN partout au super-administrateur', () => {
    expect(roleIn(user([], true), 'nimporte')).toBe('ADMIN');
  });

  it('limite une clé API à la lecture de son locataire', () => {
    const k: Principal = { kind: 'apiKey', keyId: 'k', tenantId: 't1' };
    expect(roleIn(k, 't1')).toBe('VIEWER');
    expect(hasRole(k, 't1', 'OPERATOR')).toBe(false);
    expect(roleIn(k, 't2')).toBeNull();
  });
});

describe('ChirpstackTokenGuard', () => {
  const ctx = (authorization?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          header: (name: string) =>
            name === 'authorization' ? authorization : undefined,
        }),
      }),
    }) as unknown as ExecutionContext;
  const guard = new ChirpstackTokenGuard();
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('accepte le bon jeton et refuse les autres', () => {
    process.env.INGEST_CHIRPSTACK_TOKEN = 'secret-partage';
    expect(guard.canActivate(ctx('Bearer secret-partage'))).toBe(true);
    expect(() => guard.canActivate(ctx('Bearer autre'))).toThrow(
      UnauthorizedException,
    );
    expect(() => guard.canActivate(ctx())).toThrow(UnauthorizedException);
  });

  it('reste ouvert en développement sans jeton, fermé en production', () => {
    delete process.env.INGEST_CHIRPSTACK_TOKEN;
    process.env.NODE_ENV = 'development';
    expect(guard.canActivate(ctx())).toBe(true);
    process.env.NODE_ENV = 'production';
    expect(() => guard.canActivate(ctx())).toThrow(UnauthorizedException);
  });
});
