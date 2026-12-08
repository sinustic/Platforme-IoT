import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

const DESCRIPTION = `API de la plateforme IoT SinusIoT : objets, mesures, alertes, intégrations.

**Authentification.** Deux façons de s'identifier :

- un **jeton** obtenu par \`POST /api/v1/auth/login\`, envoyé dans l'en-tête \`Authorization: Bearer <jeton>\` (comptes utilisateur) ;
- une **clé API** de locataire, envoyée dans l'en-tête \`X-API-Key: siot_...\` (applications et scripts : lecture des données et envoi direct de mesures).

**Droits.** Chaque route indique le rôle minimal sur le locataire : lecteur, opérateur ou administrateur. Sans accès au locataire, la réponse est 404 ; avec un rôle insuffisant, 403.

**Dates.** ISO 8601 en UTC (ex. \`2026-12-07T08:00:00Z\`).

Guide de démarrage : https://github.com/sinustic/Platforme-IoT/tree/main/docs/03-api`;

/** Documentation interactive (Swagger UI) sur /api/docs et contrat OpenAPI sur /api/docs/openapi.json. */
export function setupOpenApi(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('API SinusIoT')
    .setDescription(DESCRIPTION)
    .setVersion(process.env.npm_package_version ?? '0.10.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'jeton',
    )
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-API-Key' }, 'cle-api')
    .addSecurityRequirements('jeton')
    .addSecurityRequirements('cle-api')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: 'api/docs/openapi.json',
    customSiteTitle: 'API SinusIoT',
    swaggerOptions: { persistAuthorization: true, docExpansion: 'none' },
  });
}
