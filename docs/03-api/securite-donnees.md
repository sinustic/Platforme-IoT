# Sécurité et données : OAuth2, double authentification, audit, conservation, export

Base : `/api/v1`. À l'écran : page **Sécurité** (administrateurs d'un espace) et **Mon compte** (lien sur le nom, en bas du menu).

## Applications tierces : OAuth 2.0 (client credentials)

Pour une application qui accède aux données d'un espace sans personne derrière : site d'un partenaire, tableau de bord, service d'un intégrateur. Elle échange son identifiant et son secret contre un jeton d'accès d'une heure, selon la [RFC 6749 §4.4](https://www.rfc-editor.org/rfc/rfc6749#section-4.4). La clé API (`X-API-Key`) reste disponible pour les scripts simples.

| Droit (`scope`) | Permet |
| --- | --- |
| `read` | Lire l'espace : objets, mesures, alertes (comme un lecteur) |
| `ingest` | Envoyer des mesures : `POST /ingest/direct`, `POST /ingest/lorawan` |

Un client n'a aucun droit de gestion (membres, clés, webhooks…) et ne voit que son espace.

### Obtenir un jeton

```bash
curl -s https://iot.exemple.bj/api/v1/oauth/token \
  -u "siotc_…:siots_…" \
  -d grant_type=client_credentials -d scope=read
```

```json
{ "access_token": "eyJ…", "token_type": "Bearer", "expires_in": 3600, "scope": "read" }
```

- Identifiants en `Authorization: Basic` (recommandé) ou dans le corps (`client_id`, `client_secret`). Corps `application/x-www-form-urlencoded` ou JSON.
- `scope` facultatif : par défaut, tous les droits du client.
- Le jeton s'utilise ensuite comme celui d'un compte : `Authorization: Bearer eyJ…`. Durée : `OAUTH_TOKEN_TTL` (3600 s par défaut). Pas de jeton de rafraîchissement : on en redemande un.
- Erreurs au format OAuth : `400 invalid_request`, `400 unsupported_grant_type`, `400 invalid_scope`, `401 invalid_client`.

### Gérer les clients (administrateur de l'espace)

| Méthode et chemin | Rôle |
| --- | --- |
| `GET /tenants/:tenantId/oauth-clients` | Liste (identifiant, droits, dernier jeton, révocation), sans secret |
| `POST /tenants/:tenantId/oauth-clients` | `{ name, scopes: ["read", "ingest"] }` → `{ id, clientId, clientSecret, scopes, tokenUrl }`. Le secret n'est affiché qu'ici ; seule son empreinte SHA-256 est stockée |
| `DELETE /tenants/:tenantId/oauth-clients/:clientId` | Révoque : les jetons déjà émis cessent aussitôt de fonctionner |

## Double authentification (TOTP)

Code à 6 chiffres d'une application d'authentification (Google Authenticator, Aegis, FreeOTP, Microsoft Authenticator…), [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238), en plus du mot de passe. Dix codes de secours à usage unique sont remis à l'activation.

**Obligatoire pour les administrateurs** (super-admin ou admin d'un espace) quand `AUTH_ADMIN_2FA=required`, ce qui est le défaut en production. Un administrateur qui ne l'a pas encore activée peut se connecter, mais l'API lui répond `403` avec `code: "MFA_SETUP_REQUIRED"` partout sauf `GET /auth/me` et les routes `/auth/2fa` : l'interface lui présente l'écran d'activation. Elle reste facultative pour les opérateurs et lecteurs.

### Connexion en deux étapes

1. `POST /auth/login` `{ email, password }` → `{ mfaRequired: true, mfaToken, expiresIn: "5m" }` (au lieu du jeton).
2. `POST /auth/login/2fa` `{ mfaToken, code }` → `{ accessToken, tokenType, expiresIn }`. `code` : code de l'application ou code de secours `xxxx-xxxx`.

Le `mfaToken` n'ouvre aucune autre route, ne sert qu'une fois et tombe après 5 codes faux (il faut se reconnecter). Un code de l'application ne peut pas resservir (anti-rejeu) ; un décalage d'horloge de 30 s est toléré.

### Gérer sa double authentification

| Méthode et chemin | Effet |
| --- | --- |
| `GET /auth/2fa` | `{ enabled, enabledAt, recoveryCodesLeft, required }` |
| `POST /auth/2fa/setup` | `{ secret, otpauthUri }` à scanner (QR code) ; pas encore actif |
| `POST /auth/2fa/enable` | `{ code }` → `{ recoveryCodes }` (affichés une seule fois) |
| `POST /auth/2fa/recovery-codes` | `{ code }` → 10 nouveaux codes, les anciens ne marchent plus |
| `POST /auth/2fa/disable` | `{ password, code }` ; refusé (403) si elle est obligatoire pour le compte |
| `POST /auth/users/:userId/2fa/reset` | Super-admin : retire la double authentification d'un compte qui a perdu téléphone et codes |

Le secret est chiffré en base avec `SECRETS_KEY` (AES-256-GCM) : changer cette clé oblige chaque compte à réactiver la double authentification. Les codes de secours ne sont stockés que sous forme d'empreinte.

## Journal d'audit

Chaque requête qui modifie quelque chose (`POST`, `PUT`, `PATCH`, `DELETE`), réussie ou refusée, est tracée : date, auteur (compte, clé API ou client OAuth2), adresse IP, espace concerné, route, cible, code de réponse et champs envoyés, sans mots de passe, secrets ni clés. S'y ajoutent les connexions (réussies et échouées), les événements de double authentification, les jetons OAuth2 demandés et les exports JSON. L'ingestion des mesures n'y figure pas (volume).

Conservation : **12 mois**, purge chaque nuit à 2 h. Le journal survit à la suppression d'un espace ou d'un compte (il n'a pas de clé étrangère).

| Méthode et chemin | Rôle |
| --- | --- |
| `GET /tenants/:tenantId/audit` | Journal d'un espace (admin) |
| `GET /audit` | Toute la plateforme, connexions comprises (super-admin) |

Paramètres : `limit` (1 à 200, 50 par défaut), `before` (pagination : valeur `next` de la page précédente), `action` (texte contenu, ex. `api-keys`, `auth.login`), `actorId`. Réponse : `{ retentionDays, items, next }`.

## Durées de conservation par catégorie

| Catégorie | Défaut | Bornes | Réglable par l'espace |
| --- | --- | --- | --- |
| `measurements` : mesures | 730 j (`RETENTION_MEASUREMENTS_DAYS`) | 30 à 3650 j | oui |
| `uplinks` : trames reçues (métadonnées radio, charge brute) | 180 j (`RETENTION_UPLINKS_DAYS`) | 7 à 730 j | oui |
| `alerts` : alertes résolues et leurs notifications | 730 j (`RETENTION_ALERTS_DAYS`) | 90 à 3650 j | oui |
| `webhookDeliveries` : journal des webhooks | 30 j | — | non |
| `audit` : journal d'audit | 365 j | — | non |

- `GET /tenants/:tenantId/retention` (lecteur) : durée effective, défaut, bornes et `custom` pour chaque catégorie.
- `PUT /tenants/:tenantId/retention` (admin) : `{ measurements?, uplinks?, alerts? }` en jours ; `null` rétablit le défaut de la plateforme.

La purge passe chaque nuit à 3 h, espace par espace (un sous-espace a ses propres réglages). Les alertes ouvertes ou acquittées ne sont jamais purgées.

## Export JSON d'un espace

`GET /tenants/:tenantId/export.json` (admin, compte utilisateur) télécharge `sinusiot-<slug>-<date>.json` :

`format`, `version`, `exportedAt`, `tenant`, `subtenants`, `members`, `projects`, `deviceProfiles`, `devices`, `alertRules`, `alerts` (avec notifications), `webhooks`, `apiKeys`, `oauthClients`, `mqttCredentials`, `retention`, `auditLog`, `measurements` (`{ time, deviceId, name, value }`), et `uplinks` avec `?uplinks=true`.

Les mots de passe, empreintes de clés, secrets de webhooks et de clients OAuth2 n'y figurent pas. Le document est écrit au fil de l'eau (mesures lues par lots de 5000) : la taille de l'espace ne pèse pas sur la mémoire du serveur. Chaque export est tracé dans le journal d'audit.
