# Qualité de service

SinusIoT mesure la qualité du service rendu à un espace : réception des trames, continuité, facteurs d'étalement, autonomie des batteries, délai des alertes SMS et disponibilité des passerelles. Chaque indicateur est comparé à une cible ; le résultat sert de preuve dans un bilan de pilote ou un rapport mensuel. L'écran **Qualité** de l'interface affiche ces indicateurs et exporte chaque tableau en CSV.

## Points d'accès

| Méthode et chemin | Contenu | Rôle |
| --- | --- | --- |
| `GET /tenants/:id/quality?from=&to=&gapMinutes=` | Indicateurs de l'espace : synthèse, détail par objet, délais des SMS, passerelles utilisées | lecteur |
| `GET /tenants/:id/quality/export.csv?table=&sep=` | Un tableau en CSV : `devices` (défaut), `alerts` ou `gateways` ; `sep=semicolon` pour Excel | lecteur |
| `GET /network/quality?from=&to=` | Vue réseau : toutes les passerelles, réception et facteurs d'étalement de tous les objets, plus long silence de la collecte | opérateur de la plateforme |

`from` et `to` sont des dates ISO 8601 (30 derniers jours par défaut, un an au plus). `gapMinutes` (60 par défaut) est le silence au-delà duquel le fonctionnement d'un objet est considéré comme interrompu.

## Calcul des indicateurs

| Indicateur | Calcul | Cible par défaut |
| --- | --- | --- |
| Taux de réception | Trames distinctes reçues / trames attendues d'après le compteur de trames (`fCnt`). Un saut de n compte n trames attendues ; un compteur qui recule (redémarrage) ou saute de plus de 16 384 compte une trame. Les retransmissions d'un même compteur ne comptent qu'une fois. Les objets sans compteur (envoi direct) ne sont pas mesurés. | ≥ 95 % |
| Délai mesure → SMS | Du dernier relevé de la grandeur surveillée avant l'ouverture de l'alerte au premier SMS envoyé avec succès. Seules les alertes portant sur une grandeur comptent (pas les objets muets). La synthèse retient le plus long délai. | ≤ 120 s |
| Disponibilité des passerelles | 1 − durée des périodes hors ligne / durée de la période (comptée depuis l'ajout de la passerelle si elle est plus récente). Les périodes qui se chevauchent ne comptent qu'une fois. Une passerelle jamais vue n'est pas mesurée. Dans la vue d'un espace : les passerelles qui ont relayé ses trames. | ≥ 99 % |
| Trames en SF7 à SF9 | Part des trames LoRaWAN reçues avec un facteur d'étalement de 7 à 9, signe d'une bonne densité de passerelles | ≥ 70 % |
| Fonctionnement continu | Plus longue durée sans silence supérieur à `gapMinutes`. La synthèse retient l'objet actif le moins bon. | 100 jours |
| Autonomie projetée | Régression linéaire de la batterie sur la période, extrapolée jusqu'au seuil : 0 % pour `battery`, `battery.level`, `battery_level`, `battery.percent` ; `QUALITY_BATTERY_CUTOFF_VOLTS` (3,0 V par défaut) pour `battery.voltage`, `battery_voltage`, `vbat`. Moins d'un jour de mesures : non mesurable. Une batterie qui ne baisse pas, ou dont la baisse projette plus de dix ans, est déclarée stable. | ≥ 3 ans |

Chaque indicateur porte un verdict : `ok` (cible atteinte), `ko` (sous la cible) ou `na` (non mesurable sur la période).

Les cibles se règlent par variables d'environnement de l'API : `QUALITY_TARGET_DELIVERY` (0,95), `QUALITY_TARGET_ALERT_SECONDS` (120), `QUALITY_TARGET_AVAILABILITY` (0,99), `QUALITY_TARGET_LOW_SF` (0,7), `QUALITY_TARGET_AUTONOMY_DAYS` (1095), `QUALITY_TARGET_CONTINUOUS_DAYS` (100).

## Limites

- La disponibilité d'une passerelle repose sur la supervision du réseau : une coupure est détectée après le délai de passage hors ligne (4 minutes par défaut).
- La disponibilité du serveur lui-même se mesure de l'extérieur, par une sonde qui interroge `/api/v1/health`. La vue réseau donne le plus long silence de la collecte, qui révèle une interruption de la chaîne de réception.
- Les trames perdues avant la première trame reçue de la période ne sont pas comptées.
