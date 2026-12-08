import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  fromChirpstackUplink,
  fromDirectJson,
  fromLnsUplink,
  InvalidPayloadError,
  type NormalizedMessage,
} from '@sinusiot/message-model';
import {
  MessageStoreService,
  type StoreOptions,
  type StoreResult,
} from './message-store.service.js';

export interface IngestResult {
  message: NormalizedMessage;
  result: StoreResult;
}

/**
 * Point d'entrée unique des données : chaque connecteur convertit sa source
 * en message normalisé, puis le message suit la même chaîne quel que soit
 * le protocole.
 */
@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(private readonly store: MessageStoreService) {}

  fromChirpstack(body: unknown): Promise<IngestResult> {
    return this.accept(() => fromChirpstackUplink(body));
  }

  fromDirect(
    body: unknown,
    protocol: 'mqtt' | 'http',
    options: StoreOptions = {},
  ): Promise<IngestResult> {
    return this.accept(() => fromDirectJson(body, protocol), options);
  }

  /** Trame LoRaWAN d'un serveur réseau tiers, au format standard SinusIoT. */
  fromLns(body: unknown, options: StoreOptions = {}): Promise<IngestResult> {
    return this.accept(() => fromLnsUplink(body), options);
  }

  private async accept(
    convert: () => NormalizedMessage,
    options: StoreOptions = {},
  ): Promise<IngestResult> {
    let message: NormalizedMessage;
    try {
      message = convert();
    } catch (error) {
      if (error instanceof InvalidPayloadError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const result = await this.store.store(message, options);
    const ref = `${message.device.source}/${message.device.externalId}`;
    if (!result.stored && result.reason === 'forbidden') {
      throw new ForbiddenException(
        `objet ${ref} hors du locataire de cette clé`,
      );
    }
    if (result.stored) {
      this.logger.debug(
        `${message.id} : ${result.measurements} mesure(s) pour ${ref}`,
      );
    } else {
      this.logger.warn(`${message.id} ignoré (${result.reason}) : ${ref}`);
    }
    return { message, result };
  }
}
