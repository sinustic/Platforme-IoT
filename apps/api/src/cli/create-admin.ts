/**
 * Crée (ou promeut) un opérateur de la plateforme (super-admin).
 *
 *   npm run admin:create -w @sinusiot/api -- <email> "<nom>"
 *
 * Le mot de passe est lu dans la variable SINUSIOT_ADMIN_PASSWORD
 * (12 caractères minimum), pour ne pas apparaître dans l'historique du shell.
 */
import { existsSync } from 'node:fs';
import { hashPassword } from '../auth/password.js';
import { PrismaService } from '../prisma/prisma.service.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const [email, name] = process.argv.slice(2);
const password = process.env.SINUSIOT_ADMIN_PASSWORD ?? '';

if (!email || !name || password.length < 12) {
  console.error(
    'Usage : SINUSIOT_ADMIN_PASSWORD=... npm run admin:create -w @sinusiot/api -- <email> "<nom>"\n' +
      '(mot de passe de 12 caractères minimum)',
  );
  process.exit(1);
}

const prisma = new PrismaService();
await prisma.$connect();
const passwordHash = await hashPassword(password);
const user = await prisma.user.upsert({
  where: { email: email.toLowerCase() },
  create: {
    email: email.toLowerCase(),
    name,
    passwordHash,
    isSuperAdmin: true,
  },
  update: { name, passwordHash, isSuperAdmin: true },
});
console.log(`Super-admin prêt : ${user.email}`);
await prisma.$disconnect();
