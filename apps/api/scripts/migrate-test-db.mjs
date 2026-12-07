// Applique les migrations sur la base de test avant les tests e2e.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!process.env.DATABASE_URL && existsSync('.env.test')) process.loadEnvFile('.env.test');
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? '')) {
  console.error('DATABASE_URL doit viser une base *_test');
  process.exit(1);
}
execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });
