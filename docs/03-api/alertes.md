# Alertes

Base : `/api/v1`. Une **règle** décrit quand prévenir. Une **alerte** naît quand la règle se déclenche pour un objet, et se termine d'elle-même au retour à la normale.

## Règles

Deux types de règles :

| Type | Se déclenche quand | Se termine quand |
| --- | --- | --- |
| `THRESHOLD` (seuil) | un message porte une mesure qui franchit le seuil (`gt` >, `gte` ≥, `lt` <, `lte` ≤) | un message porte la même mesure revenue dans la norme |
| `SILENCE` (objet muet) | l'objet n'a rien envoyé depuis `silenceMinutes` (vérifié chaque minute) | l'objet envoie un nouveau message |

Une règle porte sur un objet (`deviceId`) ou sur tous les objets du locataire. Elle a une gravité (`INFO`, `WARNING`, `CRITICAL`) et des destinataires : numéros au format international (`smsTo`, ex. `+2290197000000`) et adresses e-mail (`emailTo`), 10 au plus chacun. Les objets désactivés ne déclenchent pas d'alerte de silence.

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `GET /tenants/:id/alert-rules` | Règles du locataire | lecteur |
| `POST /tenants/:id/alert-rules` | Créer `{ name, kind, severity?, deviceId?, measurement, operator, threshold }` ou `{ name, kind: "SILENCE", silenceMinutes }`, plus `smsTo?`, `emailTo?`, `enabled?` | opérateur |
| `PATCH /alert-rules/:id` | Modifier le nom, la gravité, le seuil, le délai, les destinataires, ou (dés)activer | opérateur |
| `DELETE /alert-rules/:id` | Supprimer la règle et ses alertes | opérateur |

## Alertes

Il y a au plus une alerte non terminée par règle et par objet : une mesure qui reste au-dessus du seuil ne renvoie pas de SMS à chaque message. Le statut évolue ainsi :

`OPEN` (à traiter) → `ACKNOWLEDGED` (prise en charge par un opérateur, facultatif) → `RESOLVED` (retour à la normale).

À l'ouverture et à la fin d'une alerte, chaque destinataire reçoit un SMS et/ou un e-mail court :

```text
[SinusIoT] Critique : Chambre froide 2, temperature = 9,25 (seuil > 8, Chaîne du froid).
[SinusIoT] Fin d'alerte : Chambre froide 2, temperature revenu à 6 (Chaîne du froid).
```

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `GET /tenants/:id/alerts?status=active\|resolved\|all&deviceId=` | Alertes (200 plus récentes), `active` par défaut | lecteur |
| `GET /alerts/:id` | Détail, avec la trace de chaque SMS et e-mail (`ok`, `error`) | lecteur |
| `POST /alerts/:id/acknowledge` | Prendre en charge | opérateur |

## Envoi des SMS et e-mails

| Variable | Rôle |
| --- | --- |
| `SMS_PROVIDER` | `log` (défaut : le SMS est écrit dans le journal de l'API) ou `twilio` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Compte Twilio et numéro ou nom d'expéditeur |
| `SMTP_URL` | Serveur d'envoi, ex. `smtp://utilisateur:motdepasse@smtp.exemple.com:587`. Sans valeur, l'e-mail est écrit dans le journal |
| `MAIL_FROM` | Expéditeur, ex. `SinusIoT <alertes@exemple.bj>` |

Les envois partent juste après l'enregistrement du message (en quelques secondes). Un échec d'envoi est tracé mais ne bloque ni l'ingestion ni les autres destinataires. Un agrégateur SMS local (opérateurs béninois) s'ajoute dans `apps/api/src/alerts/senders.ts` sans toucher au reste.
