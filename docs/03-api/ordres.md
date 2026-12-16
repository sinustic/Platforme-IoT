# Ordres aux objets (downlink)

Un ordre est un message envoyé **vers** un objet : démarrer ou arrêter une pompe, changer la cadence de mesure, régler un seuil. SinusIoT met l'ordre dans la file de l'objet, garde l'historique et suit son état jusqu'à l'accusé de réception.

## Modèles d'ordres

L'administrateur de l'espace prépare les ordres courants une fois pour toutes (interface : **Espace → Modèles d'ordres**). Les opérateurs les envoient ensuite d'un clic depuis la fiche de l'objet, sans manipuler d'octets.

Un modèle porte :

- un **port** applicatif (`fPort`, 1 à 223) et le **début de la charge** en hexadécimal (ex. `01` pour « marche ») : ce sont les valeurs de la documentation du fabricant ;
- en option un **paramètre** saisi à l'envoi, codé octet de poids fort en premier après le début de la charge : `u8`, `u16`, `u32` (entiers non signés) ou `i8`, `i16`, `i32` (signés), avec un minimum et un maximum. Exemple : début `02`, paramètre `u16` de 1 à 1440 min, valeur 15 → l'objet reçoit `02 00 0F` ;
- l'option **accusé** : l'objet doit confirmer la réception (downlink confirmé en LoRaWAN).

| Route | Rôle |
| --- | --- |
| `GET /tenants/:id/command-templates` | lecteur |
| `POST /tenants/:id/command-templates` | administrateur (compte utilisateur) |
| `PUT /command-templates/:id`, `DELETE /command-templates/:id` | administrateur (compte utilisateur) |

```json
{
  "name": "Cadence de mesure",
  "fPort": 11,
  "payloadHex": "02",
  "confirmed": false,
  "param": { "label": "Cadence", "unit": "min", "type": "u16", "min": 1, "max": 1440 }
}
```

## Envoyer un ordre

`POST /devices/:id/commands`

- avec un modèle : `{ "templateId": "…", "value": 15 }` (`value` seulement si le modèle a un paramètre) ;
- ordre libre : `{ "fPort": 20, "payloadHex": "ff00", "confirmed": true }`.

Option `ttlMinutes` : durée de vie dans la file (24 h par défaut, 7 jours au plus). Passé ce délai, un ordre qui n'est pas parti est marqué expiré.

| Qui | Modèle | Ordre libre |
| --- | --- | --- |
| Lecteur | non | non |
| Opérateur | oui | non |
| Administrateur | oui | oui |
| Clé API de l'espace | oui | oui |

La clé API peut envoyer des ordres pour qu'une application cliente pilote ses objets (ex. arrosage automatique). Une file compte 20 ordres en attente au plus par objet.

`DELETE /devices/:id/commands/queue` (opérateur ou clé API) annule les ordres pas encore partis. Le serveur réseau ne sait vider qu'une file entière : tous les ordres en file de l'objet sont annulés.

## Historique et états

`GET /devices/:id/commands?limit=50` (lecteur) : du plus récent au plus ancien. `GET /commands/:id` : un ordre.

| État | Sens |
| --- | --- |
| `QUEUED` | En file, pas encore parti |
| `SENT` | Émis par une passerelle (LoRaWAN) ou remis à l'objet (direct). État final d'un ordre LoRaWAN sans accusé |
| `DELIVERED` | L'objet a accusé réception |
| `FAILED` | Erreur du serveur réseau, objet qui n'a pas accusé réception, ou refus de l'objet (`error` donne la raison) |
| `EXPIRED` | Pas parti (ou, en direct, pas acquitté) avant l'échéance |
| `CANCELLED` | Retiré de la file |

Un envoi refusé par le serveur réseau (injoignable, objet absent) répond 502 et reste dans l'historique avec l'état `FAILED`.

## Objets LoRaWAN

L'ordre passe par la file de l'objet dans ChirpStack (l'espace doit être raccordé au réseau). Un objet de **classe A** n'écoute qu'après avoir émis : l'ordre part juste après son prochain message, donc avec le délai d'une mesure. Une classe C le reçoit aussitôt.

SinusIoT suit l'ordre grâce aux événements de l'intégration de ChirpStack, par MQTT ou par l'intégration HTTP (`POST /ingest/chirpstack?event=…`) :

- `txack` : la passerelle a émis l'ordre → `SENT` ;
- `ack` : accusé de l'objet (`acknowledged`) → `DELIVERED`, sinon `FAILED` ;
- `log` avec `queue_item_id` : `EXPIRED` ou, au niveau `ERROR`, `FAILED` (ex. charge trop longue pour le débit de l'objet).

Les objets d'un serveur réseau tiers (source `lns`) reçoivent leurs ordres par ce serveur, pas par SinusIoT.

## Objets en envoi direct

Un objet IP (cellulaire, automate) reçoit l'ordre de deux façons, et en accuse toujours réception : c'est ce qui retire l'ordre de sa file.

**MQTT** : le compte MQTT de l'espace s'abonne à `sinusiot/{slug}/down/{identifiant de l'objet}` et reçoit :

```json
{ "id": "…", "name": "Cadence de mesure", "fPort": 11, "payloadHex": "02000f", "value": 15, "expiresAt": "…" }
```

Il répond sur `sinusiot/{slug}/ack/{identifiant de l'objet}` avec `{ "id": "…", "ok": true }`, ou `{ "id": "…", "ok": false, "error": "pompe en défaut" }`. Les comptes MQTT créés avant les ordres reçoivent ces droits à la création du compte suivant de l'espace.

**HTTP**, pour un objet sans MQTT, avec la clé API de l'espace :

- `GET /devices/:id/commands/pending` : ordres à exécuter, servis à nouveau tant qu'ils ne sont pas acquittés ;
- `POST /devices/:id/commands/:commandId/ack` avec `{ "ok": true }` ou `{ "ok": false, "error": "…" }`.

```bash
curl -H "X-API-Key: siot_..." https://iot.exemple.bj/api/v1/devices/<id>/commands/pending
```
