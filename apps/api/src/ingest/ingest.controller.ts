import { Body, Controller, HttpCode, Post, Query } from '@nestjs/common';
import { IngestService } from './ingest.service.js';

@Controller('ingest')
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  /**
   * Intégration HTTP de ChirpStack v4 (encodage JSON).
   * ChirpStack ajoute `?event=up|join|status|...` ; seuls les « up » portent des mesures.
   */
  @Post('chirpstack')
  @HttpCode(202)
  async chirpstack(@Query('event') event: string | undefined, @Body() body: unknown) {
    if (event && event !== 'up') {
      return { accepted: false, reason: `événement ${event} ignoré` };
    }
    const { message, result } = await this.ingest.fromChirpstack(body);
    return { accepted: result.stored, result, message };
  }

  /** Envoi direct en JSON : objets cellulaires, passerelles industrielles, scripts. */
  @Post('direct')
  @HttpCode(202)
  async direct(@Body() body: unknown) {
    const { message, result } = await this.ingest.fromDirect(body, 'http');
    return { accepted: result.stored, result, message };
  }
}
