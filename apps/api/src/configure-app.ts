import type { INestApplication } from '@nestjs/common';

/** Réglages communs à l'application et aux tests de bout en bout. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}
