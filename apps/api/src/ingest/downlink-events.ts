import { Injectable, Logger } from '@nestjs/common';

/**
 * Événements qui concernent les ordres envoyés aux objets : émission et
 * accusé de réception côté ChirpStack (`txack`, `ack`, `log`), accusé d'un
 * objet en envoi direct. L'ingestion (HTTP et MQTT) les reçoit et les passe
 * au module des ordres, qui s'abonne ici.
 */
export type DownlinkEvent =
  | { kind: 'chirpstack'; event: 'txack' | 'ack' | 'log'; body: unknown }
  | { kind: 'direct-ack'; tenantId: string; deviceId: string; body: unknown };

export const CHIRPSTACK_DOWNLINK_EVENTS = ['txack', 'ack', 'log'] as const;

export function isChirpstackDownlinkEvent(
  e: string | undefined,
): e is 'txack' | 'ack' | 'log' {
  return (CHIRPSTACK_DOWNLINK_EVENTS as readonly string[]).includes(e ?? '');
}

@Injectable()
export class DownlinkEvents {
  private readonly logger = new Logger(DownlinkEvents.name);
  private handler?: (e: DownlinkEvent) => Promise<boolean>;

  on(handler: (e: DownlinkEvent) => Promise<boolean>) {
    this.handler = handler;
  }

  /** true : l'événement concernait un ordre connu. */
  async emit(e: DownlinkEvent): Promise<boolean> {
    if (!this.handler) {
      this.logger.debug('aucun module d’ordres : événement ignoré');
      return false;
    }
    return this.handler(e);
  }
}
