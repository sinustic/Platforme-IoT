# Sous-espaces, quotas et SMS par espace

## Sous-espaces

Un espace (locataire) peut ouvrir lui-même des **sous-espaces** : un par cours dans une université, un par service dans une mairie, un par client chez un intégrateur. Chaque sous-espace a ses propres objets, alertes, webhooks, clés API et membres, isolés des autres sous-espaces.

- **Un seul niveau** : un sous-espace ne peut pas avoir de sous-espaces.
- **Identifiant court préfixé** : `cours-iot` dans `univ-abc` devient `univ-abc-cours-iot` (64 caractères au plus).
- **Rôles hérités** : un membre de l'espace parent a le même rôle dans tous ses sous-espaces, sans y être ajouté. Un rôle donné directement dans le sous-espace s'applique s'il est plus élevé. Un membre du seul sous-espace ne voit pas le parent ni les autres sous-espaces.
- **Suppression** : seulement quand le sous-espace n'a plus d'objet, de compte MQTT ni de sous-espace.

| Route | Rôle |
| --- | --- |
| `GET /tenants/:id/subtenants` | administrateur de l'espace |
| `POST /tenants/:id/subtenants` `{ slug, name, maxDevices? }` | administrateur de l'espace (compte utilisateur) |
| `PATCH /tenants/:id` `{ name?, maxDevices?, maxSubtenants?, smsQuotaMonthly? }` | voir ci-dessous |
| `DELETE /tenants/:id` | administrateur du parent (sous-espace) ou opérateur de la plateforme (espace principal) |

`GET /auth/me` liste aussi les sous-espaces hérités, avec `parentId` et le rôle effectif.

## Quotas

| Quota | Porté par | Fixé par |
| --- | --- | --- |
| `maxDevices` d'un espace principal | l'espace et tous ses sous-espaces | opérateur de la plateforme |
| `maxDevices` d'un sous-espace | le sous-espace seul | administrateur du parent |
| `maxSubtenants` | l'espace principal | opérateur de la plateforme |
| `smsQuotaMonthly` | l'espace principal et ses sous-espaces | opérateur de la plateforme |

`null` signifie sans limite. Un objet de trop est refusé avec `409` (« quota d'objets atteint »). Un administrateur ne peut pas relever les quotas de son propre espace.

## SMS d'alerte par espace

Chaque espace principal choisit le compte qui envoie ses SMS d'alerte. Ses sous-espaces utilisent ses réglages et son forfait.

- **`PLATFORM`** (par défaut) : le compte de la plateforme (`SMS_PROVIDER`), dans la limite de `smsQuotaMonthly` SMS réussis par mois civil (UTC), sous-espaces compris. Forfait épuisé : le SMS n'est pas envoyé et l'échec est tracé dans les notifications de l'alerte ; les e-mails et webhooks continuent.
- **`OWN`** : le compte de l'espace, sans décompte par la plateforme.
  - **Twilio** : `accountSid`, `authToken`, `from`.
  - **Agrégateur HTTP** (MTN, Moov, Orange, autres) : `url` (POST), en-tête d'authentification facultatif (`headerName`, `headerValue`), `contentType` `json` ou `form`, et un modèle de corps où `{{to}}`, `{{text}}` et `{{from}}` sont remplacés (valeurs échappées pour JSON ou encodées pour un formulaire). L'adresse suit les mêmes règles que les webhooks : https et adresse publique en production, vérifiées à l'enregistrement et avant chaque envoi.

Les identifiants sont chiffrés en base (AES-256-GCM, clé dérivée de `SECRETS_KEY`, ou de `JWT_SECRET` à défaut) et ne sont jamais renvoyés en clair : l'API n'en montre que les 4 derniers caractères. À la modification, un secret omis garde sa valeur.

| Route | Rôle |
| --- | --- |
| `GET /tenants/:id/sms` : mode, réglages masqués, forfait, SMS de la plateforme utilisés ce mois-ci, espace dont ils sont hérités | administrateur |
| `PUT /tenants/:id/sms` `{ mode, provider?, … }` (refusé sur un sous-espace : `409`) | administrateur (compte utilisateur) |
| `POST /tenants/:id/sms/test` `{ to: "+229…" }` : SMS d'essai par la route effective, un toutes les 30 s, non décompté | administrateur |

Chaque notification SMS garde sa route (`platform` ou `tenant`), base du décompte et de la facturation.

Exemple : agrégateur en JSON.

```json
{
  "mode": "OWN",
  "provider": "http",
  "url": "https://api.agregateur.exemple/v1/sms",
  "headerName": "Authorization",
  "headerValue": "Bearer …",
  "contentType": "json",
  "body": "{\"to\": \"{{to}}\", \"message\": \"{{text}}\", \"sender\": \"{{from}}\"}",
  "from": "UNIV"
}
```

## Interface web

La page **Espace** (administrateurs) regroupe les membres, les sous-espaces (création, quota, ouverture, suppression) et les SMS (forfait du mois, compte propre, SMS d'essai). Le sélecteur d'espace affiche les sous-espaces sous leur parent.
