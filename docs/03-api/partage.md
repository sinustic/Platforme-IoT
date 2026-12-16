# Tableaux de bord partagés (lecture seule, sans compte)

Un administrateur d'un espace choisit des objets et, s'il le souhaite, des grandeurs : SinusIoT délivre un lien `https://<domaine>/partage/<jeton>` à transmettre à une mairie, un partenaire ou au public. Le lien s'ouvre sans compte et ne donne que des lectures :

- les objets choisis (nom, état, position, dernier message) et leurs dernières valeurs (30 derniers jours) ;
- la courbe d'une grandeur, sur 24 h, 7 jours ou 30 jours (90 jours au plus par requête) ;
- les alertes en cours de ces objets (option, activée par défaut) ;
- une carte si des objets ont une position.

Le tableau s'actualise chaque minute. Il n'expose ni l'identifiant des objets chez leur source (DevEUI, IMEI…), ni les grandeurs non retenues, ni les autres objets de l'espace.

Dans l'interface : **Intégrations → Tableaux de bord partagés** (création, copie du lien, modification, nouveau lien, arrêt du partage, nombre de consultations).

## Gestion (comptes utilisateur)

| Route | Rôle | Effet |
| --- | --- | --- |
| `GET /tenants/:id/shares` | opérateur | Partages de l'espace, avec leur jeton et leurs consultations |
| `POST /tenants/:id/shares` | administrateur | Crée un partage |
| `GET /shares/:id` | opérateur | Un partage |
| `PATCH /shares/:id` | administrateur | Modifie titre, texte, objets, grandeurs, alertes, date de fin |
| `POST /shares/:id/rotate-token` | administrateur | Nouveau lien ; l'ancien cesse aussitôt de fonctionner |
| `DELETE /shares/:id` | administrateur | Arrête le partage ; le lien cesse de fonctionner |

Corps de création :

```json
{
  "title": "Niveau des cours d'eau",
  "description": "Relevés transmis à la mairie pour le suivi des crues.",
  "deviceIds": ["<uuid>", "<uuid>"],
  "measurements": ["water_level"],
  "showAlerts": true,
  "expiresAt": "2027-06-30T23:59:59Z"
}
```

- `deviceIds` : 1 à 200 objets, tous de l'espace (sinon 400). L'ordre est celui de l'affichage. Un objet supprimé disparaît du tableau.
- `measurements` : vide ou absent, toutes les grandeurs, y compris celles qui apparaîtront plus tard.
- `expiresAt` : facultatif, dans le futur ; `null` en modification pour retirer la limite.

Les clés API ne gèrent pas les partages : publier des données hors de l'espace est une décision d'administrateur.

## Lecture publique (sans authentification)

| Route | Contenu |
| --- | --- |
| `GET /shared/:token` | Titre, texte, producteur (nom de l'espace), objets et dernières valeurs, alertes en cours (`null` si non partagées) |
| `GET /shared/:token/devices/:deviceId/series?name=&from=&to=&points=` | Série agrégée d'une grandeur partagée d'un objet partagé, 90 jours au plus |

Réponses : 404 si le lien est inconnu (ou après un nouveau lien, ou l'arrêt du partage), 410 s'il a expiré. Les réponses portent `Cache-Control: no-store` et `X-Robots-Tag: noindex` ; la page publique ajoute `robots: noindex`.

## Sécurité

- Le jeton est aléatoire (192 bits, 32 caractères base64url). Il est conservé tel quel pour que les administrateurs puissent recopier le lien ; il ne donne accès qu'aux lectures ci-dessus.
- Le lien vaut autorisation : à transmettre comme on transmettrait un document partagé. En cas de fuite, **Nouveau lien** ou **Arrêter le partage** coupe l'accès immédiatement.
- La politique `Referrer-Policy: strict-origin-when-cross-origin` (Caddy) empêche le jeton de partir vers le serveur de tuiles de la carte.
