# ADR 0004 : Authentification et isolement par locataire

Statut : accepté

## Contexte

SinusIoT est multi-locataires : une collectivité, une entreprise ou une université ne doit jamais voir les données d'une autre. Il faut identifier des personnes (interface web) et des machines (objets cellulaires, passerelles, systèmes tiers).

## Décision

- Personnes : comptes e-mail et mot de passe (haché avec scrypt, sel aléatoire), connexion qui renvoie un JWT signé (HS256, `JWT_SECRET`), sans session côté serveur.
- Machines : clés API par locataire (`siot_` + 32 octets aléatoires), stockées sous forme d'empreinte SHA-256, révocables.
- Rôles par locataire (`ADMIN` > `OPERATOR` > `VIEWER`) dans une table d'appartenance, plus un drapeau super-admin pour l'exploitant de la plateforme.
- Une garde globale exige une identité sur toutes les routes ; les exceptions sont déclarées explicitement (`@Public()`).
- Le contrôle d'accès est fait dans les contrôleurs par un service unique (`AccessService`). Sans accès au locataire, la réponse est `404` pour ne pas révéler l'existence des données.
- L'intégration HTTP ChirpStack, qui ne gère pas de clé par locataire, est protégée par un jeton partagé.

## Conséquences

- Pas de dépendance à un fournisseur d'identité externe ; l'ajout ultérieur d'OIDC (Keycloak, Google) reste possible à côté des mots de passe.
- Un JWT reste valide jusqu'à son expiration, même si le rôle change : les rôles sont relus en base à chaque requête, seul le compte est porté par le jeton.
- L'isolement repose sur la discipline des contrôleurs : chaque nouvelle route doit appeler `AccessService`, et les tests e2e vérifient l'isolement entre deux locataires.
