/** Topic des événements « up » publiés par l'intégration MQTT de ChirpStack v4. */
export const CHIRPSTACK_UP_TOPIC = 'application/+/device/+/event/up';

/** Événements ChirpStack qui font avancer les ordres : émission, accusé, erreur. */
export const CHIRPSTACK_DOWNLINK_TOPICS = ['txack', 'ack', 'log'].map(
  (e) => `application/+/device/+/event/${e}`,
);

/**
 * Ordres vers un objet en envoi direct : `sinusiot/{slug}/down/{deviceId}`
 * (publiés par l'API) ; l'objet en accuse réception sur
 * `sinusiot/{slug}/ack/{deviceId}` avec `{ "id": "<ordre>", "ok": true }`.
 */
export const DIRECT_ACK_TOPIC = 'sinusiot/+/ack/+';

export function directDownTopic(slug: string, deviceId: string): string {
  return `sinusiot/${slug}/down/${deviceId}`;
}

/** Topics d'abonnement et d'accusé autorisés pour les comptes d'un locataire. */
export function tenantDownTopic(slug: string): string {
  return `sinusiot/${slug}/down/+`;
}
export function tenantAckTopic(slug: string): string {
  return `sinusiot/${slug}/ack/+`;
}

/**
 * Topic d'envoi direct en MQTT : `sinusiot/{slug du locataire}/up/{deviceId}`.
 * Le broker n'autorise un compte de locataire qu'à publier sous son propre slug.
 * La charge est le JSON de l'envoi direct ; `deviceId` peut être omis,
 * il est alors pris dans le topic. Une charge qui porte `devEui` est une trame
 * LoRaWAN d'un serveur réseau tiers, au format standard (`fromLnsUplink`).
 */
export const DIRECT_UP_TOPIC = 'sinusiot/+/up/+';

/** Topic de publication autorisé pour les comptes MQTT d'un locataire. */
export function tenantUpTopic(slug: string): string {
  return `sinusiot/${slug}/up/+`;
}

export type TopicRoute =
  | { kind: 'chirpstack' }
  | { kind: 'direct'; tenantSlug: string; deviceId: string }
  | { kind: 'chirpstack-downlink'; event: 'txack' | 'ack' | 'log' }
  | { kind: 'direct-ack'; tenantSlug: string; deviceId: string }
  | { kind: 'ignored' };

export function routeTopic(topic: string): TopicRoute {
  const parts = topic.split('/');
  if (
    parts.length === 6 &&
    parts[0] === 'application' &&
    parts[2] === 'device' &&
    parts[4] === 'event' &&
    parts[5] === 'up'
  ) {
    return { kind: 'chirpstack' };
  }
  if (
    parts.length === 6 &&
    parts[0] === 'application' &&
    parts[2] === 'device' &&
    parts[4] === 'event' &&
    (parts[5] === 'txack' || parts[5] === 'ack' || parts[5] === 'log')
  ) {
    return {
      kind: 'chirpstack-downlink',
      event: parts[5] as 'txack' | 'ack' | 'log',
    };
  }
  if (
    parts.length === 4 &&
    parts[0] === 'sinusiot' &&
    parts[2] === 'ack' &&
    parts[1] &&
    parts[3]
  ) {
    return { kind: 'direct-ack', tenantSlug: parts[1], deviceId: parts[3] };
  }
  if (
    parts.length === 4 &&
    parts[0] === 'sinusiot' &&
    parts[2] === 'up' &&
    parts[1] &&
    parts[3]
  ) {
    return { kind: 'direct', tenantSlug: parts[1], deviceId: parts[3] };
  }
  return { kind: 'ignored' };
}
