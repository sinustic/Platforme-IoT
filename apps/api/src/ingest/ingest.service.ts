import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  fromChirpstackUplink,
  fromDirectJson,
  InvalidPayloadError,
  type NormalizedMessage,
} from '@sinusiot/message-model';

/**
 * Point d'entrée unique des données : chaque connecteur convertit sa source
 * en message normalisé, puis le message suit la même chaîne (stockage,
 * alertes) quel que soit le protocole. Le stockage arrive à l'étape suivante.
 */
@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  fromChirpstack(body: unknown): NormalizedMessage {
    return this.accept(() => fromChirpstackUplink(body));
  }

  fromDirect(body: unknown, protocol: 'mqtt' | 'http'): NormalizedMessage {
    return this.accept(() => fromDirectJson(body, protocol));
  }

  private accept(convert: () => NormalizedMessage): NormalizedMessage {
    let message: NormalizedMessage;
    try {
      message = convert();
    } catch (error) {
      if (error instanceof InvalidPayloadError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    this.logger.debug(
      `${message.id} : ${message.measurements.length} mesure(s) de ${message.device.source}/${message.device.externalId}`,
    );
    return message;
  }
}
