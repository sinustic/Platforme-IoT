# Alertes

Base : `/api/v1`. Une **règle** décrit quand prévenir. Une **alerte** naît quand la règle se déclenche pour un objet, et se termine d'elle-même au retour à la normale.

## Règles

Quatre types de règles :

| Type | Se déclenche quand | Se termine quand |
| --- | --- | --- |
| `THRESHOLD` (seuil ou plage) | une mesure franchit le seuil (`gt` >, `gte` ≥, `lt` <, `lte` ≤) ou se place par rapport à une plage `threshold`–`thresholdHigh` (`outside` : en dehors, ex. chaîne du froid 2–8 °C ; `between` : dedans) | la mesure revient dans la norme (au-delà de la marge `hysteresis` si elle est fixée) |
| `RATE` (vitesse) | la variation par heure, calculée sur `windowMinutes` (10 min à 24 h), franchit `threshold` (ex. niveau d'une rivière qui monte de plus de 20 cm/h ; une baisse se règle avec `lt` et un seuil négatif) | la variation revient sous le seuil |
| `STATE` (état) | la mesure prend l'état `stateValue` : `true`/`false` (allumé/éteint, on/off, 1/0 sont reconnus) ou un texte (« alarme », « ouverte »), sans tenir compte des majuscules | la mesure prend un autre état |
| `SILENCE` (objet muet) | l'objet n'a rien envoyé depuis `silenceMinutes` (vérifié chaque minute) | l'objet envoie un nouveau message |

La vitesse se calcule entre la plus ancienne mesure de la fenêtre et la mesure reçue ; il faut au moins la moitié de la fenêtre entre les deux, pour ne pas extrapoler un bruit de mesure.

Options des règles de seuil, de vitesse et d'état :

- `durationMinutes` (0 à 1440) : la condition doit tenir sans interruption pendant ce délai avant que l'alerte s'ouvre. Un message revenu dans la norme (ou dans la marge) remet le compte à zéro. Sans nouveau message, la vérification de chaque minute ouvre l'alerte quand le délai est atteint, avec la dernière valeur reçue.
- `hysteresis` (seuil et vitesse) : marge de retour à la normale dans l'unité de la mesure. Avec `gt 5` et une marge de `0.2`, l'alerte s'ouvre au-dessus de 5 et ne se termine que sous 4,8 : une mesure qui oscille autour du seuil n'envoie pas dix SMS.

Une règle porte sur un objet (`deviceId`) ou sur tous les objets du locataire. Elle a une gravité (`INFO`, `WARNING`, `CRITICAL`) et des destinataires : numéros au format international (`smsTo`, ex. `+2290197000000`) et adresses e-mail (`emailTo`), 10 au plus chacun. Les objets désactivés ne déclenchent pas d'alerte de silence.

**Relance et escalade.** Avec `repeatMinutes` (5 à 1440), une alerte qui reste « à traiter » est renvoyée à ses destinataires toutes les `repeatMinutes`, `maxRepeats` fois au plus (3 par défaut, 10 au plus). Les numéros `escalateSmsTo` sont prévenus en plus dès la première relance. La prise en charge arrête les relances. `repeatMinutes: null` les désactive.

**Essai daté.** `POST /alert-rules/:id/test` envoie à tous les destinataires un message d'essai daté (heure de `DISPLAY_TIMEZONE`, Afrique de l'Ouest par défaut). Chaque envoi est tracé et compte dans le quota SMS comme une alerte ; la règle garde la date et le résultat du dernier essai (`lastTestAt`, `lastTestOk`).

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `GET /tenants/:id/alert-rules` | Règles du locataire | lecteur |
| `POST /tenants/:id/alert-rules` | Créer `{ name, kind, severity?, deviceId?, ... }` avec les champs du type : `measurement`, `operator`, `threshold`, `thresholdHigh?` (seuil), plus `windowMinutes` (vitesse) ; `measurement`, `stateValue` (état) ; `silenceMinutes` (silence). Options : `durationMinutes?`, `hysteresis?`, `smsTo?`, `emailTo?`, `repeatMinutes?`, `maxRepeats?`, `escalateSmsTo?`, `enabled?` | opérateur |
| `PATCH /alert-rules/:id` | Modifier le nom, la gravité, la condition (seuils, fenêtre, état, durée, marge, délai), les destinataires, les relances, ou (dés)activer. Le type, la mesure et l'objet ne changent pas | opérateur |
| `POST /alert-rules/:id/test` | Envoi d'essai daté | opérateur |
| `DELETE /alert-rules/:id` | Supprimer la règle et ses alertes | opérateur |

## Alertes

Il y a au plus une alerte non terminée par règle et par objet : une mesure qui reste au-dessus du seuil ne renvoie pas de SMS à chaque message. Le statut évolue ainsi :

`OPEN` (à traiter) → `ACKNOWLEDGED` (prise en charge par un opérateur, facultatif) → `RESOLVED` (retour à la normale).

À l'ouverture et à la fin d'une alerte, chaque destinataire reçoit un SMS et/ou un e-mail court :

```text
[SinusIoT] Critique : Chambre froide 2, temperature = 9,25 (seuil > 8, Chaîne du froid).
[SinusIoT] Fin d'alerte : Chambre froide 2, temperature revenu à 6 (Chaîne du froid).
[SinusIoT] Critique : Frigo vaccins, temperature = 9,2 depuis 35 min (plage 2 à 8, Chaîne du froid).
[SinusIoT] Critique : Limnimètre, niveau_cm monte de 35/h sur 1 h (seuil > 20/h, Crue).
[SinusIoT] Critique : Détecteur 3, fumee = allumé (Départ de feu).
[SinusIoT] Relance 1/3, non prise en charge depuis 15 min : Critique : Limnimètre, niveau_cm monte de 35/h sur 1 h (seuil > 20/h, Crue).
[SinusIoT] Essai de la règle « Crue », envoyé le 16/12/2026 à 11:05. Aucune action requise.
```

| Méthode et chemin | Rôle | Accès |
| --- | --- | --- |
| `GET /tenants/:id/alerts?status=active\|resolved\|all&deviceId=` | Alertes (200 plus récentes), `active` par défaut | lecteur |
| `GET /alerts/:id` | Détail, avec la trace de chaque SMS et e-mail (`event` : `opened`, `reminder`, `resolved` ; `ok`, `error`) et le nombre de relances (`reminderCount`) | lecteur |
| `POST /alerts/:id/acknowledge` | Prendre en charge | opérateur |

## Envoi des SMS et e-mails

| Variable | Rôle |
| --- | --- |
| `SMS_PROVIDER` | `log` (défaut : le SMS est écrit dans le journal de l'API) ou `twilio` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Compte Twilio et numéro ou nom d'expéditeur |
| `SMTP_URL` | Serveur d'envoi, ex. `smtp://utilisateur:motdepasse@smtp.exemple.com:587`. Sans valeur, l'e-mail est écrit dans le journal |
| `MAIL_FROM` | Expéditeur, ex. `SinusIoT <alertes@exemple.bj>` |

Les envois partent juste après l'enregistrement du message (en quelques secondes). Un échec d'envoi est tracé mais ne bloque ni l'ingestion ni les autres destinataires. Un agrégateur SMS local (opérateurs béninois) s'ajoute dans `apps/api/src/alerts/senders.ts` sans toucher au reste.
