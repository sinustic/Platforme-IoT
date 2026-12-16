# Carte de couverture radio

Base : `/api/v1`. La carte de couverture montre où le réseau LoRaWAN reçoit les objets, et à quel niveau, à partir des trames d'objets qui donnent leur position GPS : un mappeur de terrain (testeur LoRaWAN avec GPS) promené dans la zone, ou un traceur.

## D'où viennent les points

Une trame devient un **point de mesure** quand :

- elle est LoRaWAN et a été reçue par au moins une passerelle (`uplinks.transport.gateways`) ;
- son décodeur fournit la position dans deux grandeurs de la même trame : `latitude` et `longitude`, ou `lat` et `lon`/`lng`, avec le même préfixe éventuel (`gps.lat` et `gps.lon`, `location.latitude` et `location.longitude`) ;
- la position est valide : dans les bornes, et différente de (0, 0), que les mappeurs envoient tant qu'ils n'ont pas de signal satellite.

Aucun réglage n'est nécessaire : il suffit de déclarer l'objet mappeur dans un espace, comme n'importe quel objet. Une position fixe saisie sur la fiche d'un objet ne compte pas : seules les positions transmises dans les trames font la carte.

Seules les trames **reçues** apparaissent. Une zone vide n'a pas été mesurée, ou n'est pas couverte : la carte ne distingue pas les deux.

## Mailles

Les points sont regroupés dans des mailles carrées de 50, 100, 250 (défaut), 500 ou 1 000 m de côté. La hauteur d'une maille est fixe en latitude (côté / 111 320 m par degré) ; sa largeur en longitude est corrigée par le cosinus de la latitude de sa rangée, pour rester carrée au sol.

Pour chaque trame, on retient la **meilleure réception** (RSSI et SNR maximaux parmi les passerelles qui l'ont reçue) : c'est ce qui dit si l'objet est entendu à cet endroit. Par maille :

| Champ | Sens |
| --- | --- |
| `samples` | Nombre de trames (points) dans la maille |
| `rssi.median`, `snr.median` | Médiane de la meilleure réception de chaque trame. C'est la valeur colorée sur la carte |
| `rssi.best`, `snr.best` | Meilleure valeur obtenue |
| `gateways` | Nombre de passerelles qui ont reçu au moins une trame de la maille |
| `bestGateway` | Passerelle au meilleur RSSI moyen dans la maille |
| `bounds`, `center` | Emprise de la maille (WGS 84) |
| `lastAt` | Dernier point |

L'interface classe les mailles en cinq niveaux : RSSI par paliers de 10 dB (≥ -90, -90 à -100, -100 à -110, -110 à -120, < -120 dBm), SNR par paliers de 5 dB (≥ 5, 0 à 5, -5 à 0, -10 à -5, < -10 dB).

## Routes

Deux vues, avec les mêmes paramètres et les mêmes réponses :

| Vue | Chemin | Accès |
| --- | --- | --- |
| Tout le réseau | `/network/coverage` | Opérateurs de la plateforme |
| Un espace | `/tenants/:id/coverage` | Lecteur de l'espace ; seuls les objets de l'espace comptent (pas ceux des sous-espaces) |

| Méthode et chemin (après le préfixe) | Rôle |
| --- | --- |
| `GET` | `summary` (points, mailles, surface en km², mappeurs, passerelles, `truncated`), `mappers`, `gateways` (réceptions, RSSI et SNR moyens), `cells` |
| `GET /cells.geojson` | Les mailles en GeoJSON (`FeatureCollection` de polygones, propriétés `samples`, `gateways`, `best_gateway`, `rssi_best`, `rssi_median`, `snr_best`, `snr_median`, `last_at`), pour un SIG (QGIS…) |
| `GET /points.csv` | Points bruts : une ligne par trame **et par passerelle** qui l'a reçue (`time`, `device_id`, `device_name`, `latitude`, `longitude`, `gateway_id`, `gateway_name`, `rssi`, `snr`, `spreading_factor`, `frequency_hz`). 500 000 lignes au plus |

Paramètres de requête, tous facultatifs :

| Paramètre | Valeurs |
| --- | --- |
| `period` | `24h`, `7d`, `30d` (défaut), `90d` |
| `cell` | `50`, `100`, `250` (défaut), `500`, `1000` (mètres) |
| `deviceId` | Un seul mappeur |
| `gatewayId` | Une seule passerelle (EUI, casse indifférente) : la couverture qu'elle offre seule |
| `sep` | Export CSV : `comma` (défaut) ou `semicolon` (Excel en français) |

Au-delà de 20 000 mailles, seules les plus mesurées sont renvoyées et `summary.truncated` vaut `true` : prendre des mailles plus grandes ou une période plus courte.

## Interface

- Opérateur de la plateforme : **Réseau → Couverture** (`/reseau/couverture`).
- Membre d'un espace : **Carte → Couverture radio de vos mappeurs** (`/carte/couverture`).

Filtres (période, RSSI ou SNR, taille des mailles, mappeur, passerelle), carte des mailles avec le détail au survol, passerelles, tableaux des mappeurs et des passerelles, et exports CSV (format Excel) et GeoJSON. Les données de démonstration (`seed:demo`) ajoutent un « Mappeur de terrain » avec trois tournées autour de Cotonou.
