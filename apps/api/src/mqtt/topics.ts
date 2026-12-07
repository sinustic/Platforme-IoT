/** Topic des événements « up » publiés par l'intégration MQTT de ChirpStack v4. */
export const CHIRPSTACK_UP_TOPIC = 'application/+/device/+/event/up';

/**
 * Topic d'envoi direct en MQTT : `sinusiot/up/{deviceId}`.
 * La charge est le JSON de l'envoi direct ; `deviceId` peut être omis,
 * il est alors pris dans le topic.
 */
export const DIRECT_UP_TOPIC = 'sinusiot/up/+';

export type TopicRoute =
  | { kind: 'chirpstack' }
  | { kind: 'direct'; deviceId: string }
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
  if (parts.length === 3 && parts[0] === 'sinusiot' && parts[1] === 'up' && parts[2]) {
    return { kind: 'direct', deviceId: parts[2] };
  }
  return { kind: 'ignored' };
}
