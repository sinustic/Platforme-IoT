import { existsSync } from 'node:fs';

// Les tests e2e utilisent une vraie base PostgreSQL/TimescaleDB (sinusiot_test).
// En CI, DATABASE_URL est fourni par l'environnement.
if (!process.env.DATABASE_URL && existsSync('.env.test')) {
  process.loadEnvFile('.env.test');
}
if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error('Les tests e2e exigent une base dont le nom finit par _test');
}
