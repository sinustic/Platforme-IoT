# Authentification et accès

Base : `/api/v1`. Toutes les routes exigent une identité, sauf `GET /health`, `POST /auth/login`, `POST /auth/login/2fa`, `POST /oauth/token` et `POST /ingest/chirpstack` (protégée par son propre jeton, voir [ingestion.md](ingestion.md)).

## Deux façons de s'identifier

| Qui | Comment | Pour quoi |
| --- | --- | --- |
| Une personne | `Authorization: Bearer <jeton>` obtenu par `POST /auth/login` | Interface web, administration |
| Une machine | `X-API-Key: siot_…` créée par un admin du locataire | Envoi direct de mesures en HTTP, lecture des données par un système tiers |
| Une application tierce | `Authorization: Bearer <jeton>` obtenu par `POST /oauth/token` (OAuth 2.0 client credentials) | Lecture et envoi de mesures avec des droits limités, voir [securite-donnees.md](securite-donnees.md) |
| Un objet ou une passerelle MQTT | Compte MQTT du locataire (nom d'utilisateur et mot de passe du broker) | Envoi direct sur `sinusiot/{slug}/up/{deviceId}` |

Le jeton expire après `JWT_EXPIRES_IN` (12 h par défaut). Une clé API n'est affichée qu'une fois, à sa création : seule son empreinte SHA-256 est stockée. De même, le mot de passe d'un compte MQTT n'est affiché qu'une fois et n'est stocké que par le broker.

## Rôles

Un compte appartient à un ou plusieurs locataires, avec un rôle dans chacun. Un rôle donne aussi les droits des rôles inférieurs.

| Rôle | Droits |
| --- | --- |
| Lecteur (`VIEWER`) | Voir le locataire, ses objets et leurs mesures |
| Opérateur (`OPERATOR`) | + enregistrer, renommer, activer ou désactiver des objets |
| Admin (`ADMIN`) | + supprimer des objets, gérer les membres et les clés API |
| Super-admin (compte plateforme) | Tous les locataires ; créer des locataires ; voir les objets inconnus |
| Clé API | Lecture de son seul locataire et envoi direct pour ses objets ; aucune action de gestion |

Isolement : sur un locataire où l'on n'a aucun accès, l'API répond `404`, comme si la ressource n'existait pas. Avec un accès mais un rôle insuffisant, elle répond `403`. Sans identité valide, `401`.

## Routes

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `POST /auth/login` | `{ email, password }` → `{ accessToken, tokenType: "Bearer", expiresIn }`, ou `{ mfaRequired, mfaToken }` si la double authentification est active ([détails](securite-donnees.md#double-authentification-totp)) | public |
| `GET /auth/me` | Compte connecté et ses locataires avec le rôle | compte |
| `POST /tenants/:id/members` | Ajouter un membre `{ email, role, name?, password? }` ; `name` et `password` (10 caractères min.) requis si le compte n'existe pas | admin |
| `GET /tenants/:id/members` | Membres et rôles | admin |
| `DELETE /tenants/:id/members/:userId` | Retirer un membre | admin |
| `POST /tenants/:id/api-keys` | Créer une clé `{ name }` → `{ id, name, prefix, key }` | admin |
| `GET /tenants/:id/api-keys` | Clés (préfixe, dernière utilisation, révocation), sans la clé | admin |
| `DELETE /tenants/:id/api-keys/:keyId` | Révoquer une clé | admin |
| `POST /tenants/:id/mqtt-credentials` | Créer un compte MQTT `{ name }` → `{ id, name, username, password, topic }` | admin |
| `GET /tenants/:id/mqtt-credentials` | Comptes MQTT, sans mot de passe | admin |
| `DELETE /tenants/:id/mqtt-credentials/:credentialId` | Révoquer : le compte est supprimé du broker et ses connexions coupées | admin |

Les actions d'administration (membres, clés, comptes MQTT) exigent un compte : une clé API ne peut pas en créer d'autres.

## Premier compte

Le premier super-admin se crée en ligne de commande, sur le serveur :

```bash
npm run build -w @sinusiot/api
SINUSIOT_ADMIN_PASSWORD='au moins 12 caractères' \
  npm run admin:create -w @sinusiot/api -- admin@exemple.com "Nom Prénom"
```

Relancée sur un compte existant, la commande remet son mot de passe et le passe super-admin.

## Configuration

| Variable | Rôle |
| --- | --- |
| `JWT_SECRET` | Secret de signature des jetons, 32 caractères minimum. L'API refuse de démarrer sans |
| `JWT_EXPIRES_IN` | Durée de vie des jetons (`12h`, `30m`…) |
| `AUTH_ADMIN_2FA` | `required` (défaut en production) ou `optional` : double authentification des administrateurs |
| `OAUTH_TOKEN_TTL` | Durée de vie des jetons OAuth2, en secondes (3600 par défaut) |
| `INGEST_CHIRPSTACK_TOKEN` | Jeton attendu de l'intégration HTTP ChirpStack, obligatoire en production |
