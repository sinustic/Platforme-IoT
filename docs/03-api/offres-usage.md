# Offres et comptage de l'usage

SinusIoT compte l'usage de chaque espace mois par mois et le valorise selon l'offre souscrite. C'est la base de la facture ; il n'y a pas de paiement en ligne, la facture est établie à partir de l'export.

## Offres

Trois offres, de grille modifiable par l'opérateur de la plateforme. Tous les montants sont des entiers en FCFA (XOF).

| Offre | Code | Pour |
| --- | --- | --- |
| Éducation | `EDUCATION` | universités, écoles, travaux pratiques |
| Start-up | `STARTUP` | jeunes entreprises, projets pilotes |
| Entreprise | `ENTERPRISE` | entreprises et administrations |

Grille d'une offre : `billingMode` (quels objets sont facturés, voir ci-dessous), `pricePerDevice` (prix par objet facturé et par mois, **300 FCFA indicatif** à l'installation pour les trois offres), `monthlyFee` (forfait mensuel, 0 par défaut), `smsIncluded` et `smsPrice` (SMS d'alerte par le compte de la plateforme inclus chaque mois, puis prix de chacun ; 0 par défaut : SMS non facturés).

L'offre se choisit pour un **espace principal**. Un sous-espace n'a pas d'offre : son usage s'ajoute à celui de son parent. Un espace sans offre est compté mais valorisé à 0.

## Ce qui est compté

Pour un mois (UTC, comme le quota SMS) et un espace principal, sous-espaces compris :

- **objets enregistrés** (`declaredDevices`) ;
- **objets non désactivés** (`enabledDevices`) : enregistrés et laissés actifs par le client (`enabled`) ;
- **objets qui ont émis** (`activeDevices`) : au moins un message dans le mois ;
- **objets facturés** (`billedDevices`), selon le mode de comptage de l'offre :
  - `ACTIVE` (par défaut) : les objets qui ont émis dans le mois. Un objet muet n'est pas facturé ;
  - `REGISTERED` : tous les objets non désactivés, qu'ils aient émis ou non. Pour ne plus payer un capteur, le client le désactive ;
- **messages** reçus ;
- **SMS de la plateforme** (`smsPlatform`) : SMS d'alerte envoyés avec succès par le compte de la plateforme. Ceux d'un compte propre ne sont pas comptés.

Montant : `monthlyFee + billedDevices × pricePerDevice + max(0, smsPlatform − smsIncluded) × smsPrice`.

## Relevés mensuels

Tant qu'un mois n'est pas clos, les chiffres sont recalculés à chaque lecture (`provisional: true`). Le **1er de chaque mois à 00 h 30 UTC**, la plateforme clôt le mois précédent : un relevé figé par espace principal, avec la grille du moment et le détail par sous-espace. Un relevé clos ne change plus, même si la grille, le mode de comptage ou les données changent ensuite. Il est conservé si l'espace est supprimé (`tenantId` nul, nom et identifiant gardés). En mode `REGISTERED`, les objets non désactivés sont comptés au moment de la clôture. La clôture peut aussi être lancée à la main pour un mois terminé ; elle ignore les espaces déjà clos.

Limite connue : un objet supprimé en cours de mois n'est plus rattaché à son espace et sort du décompte du mois non clos.

## Routes

| Route | Rôle |
| --- | --- |
| `GET /plans` | tout compte connecté |
| `PATCH /plans/:code` `{ name?, description?, billingMode?, pricePerDevice?, monthlyFee?, smsIncluded?, smsPrice? }` | opérateur de la plateforme |
| `PUT /tenants/:id/plan` `{ planCode: "EDUCATION" \| "STARTUP" \| "ENTERPRISE" \| null }` | opérateur de la plateforme ; `409` pour un sous-espace |
| `GET /tenants/:id/usage?month=AAAA-MM` | administrateur de l'espace principal ; `409` pour un sous-espace |
| `GET /tenants/:id/usage/history` | administrateur de l'espace principal (24 derniers relevés clos) |
| `GET /usage?month=AAAA-MM` | opérateur de la plateforme : tous les espaces principaux |
| `GET /usage/export.csv?month=AAAA-MM&sep=semicolon` | opérateur de la plateforme ; `sep=comma` pour un CSV standard |
| `POST /usage/close?month=AAAA-MM` | opérateur de la plateforme ; `409` si le mois n'est pas terminé |

`month` vaut le mois en cours par défaut.

Colonnes de l'export : `mois, espace, identifiant, offre, statut (clos | en cours), comptage (actifs | enregistres), objets_enregistres, objets_non_desactives, objets_actifs, objets_factures, messages, sms_plateforme, prix_objet, forfait, sms_factures, prix_sms, montant_objets, montant_sms, total_fcfa`.

## Interface

- **Facturation** (opérateur de la plateforme) : grille des trois offres (mode de comptage, prix, forfait, SMS), tableau de l'usage de tous les espaces pour un mois, choix de l'offre de chaque espace, export CSV et clôture d'un mois terminé.
- **Espace › Offre et usage** (administrateur d'un espace principal) : offre, objets facturés, messages, montant estimé du mois en cours, détail par sous-espace et relevés clos.
