import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ChirpstackTokenGuard } from '../auth/chirpstack-token.guard.js';
import { CurrentPrincipal, Public } from '../auth/decorators.js';
import { canIngest, type Principal } from '../auth/principal.js';
import { NoAudit } from '../audit/audit.interceptor.js';
import {
  DownlinkEvents,
  isChirpstackDownlinkEvent,
} from './downlink-events.js';
import { IngestService } from './ingest.service.js';

@ApiTags('Ingestion')
@NoAudit()
@Controller('ingest')
export class IngestController {
  constructor(
    private readonly ingest: IngestService,
    private readonly downlinks: DownlinkEvents,
  ) {}

  /**
   * Intégration HTTP de ChirpStack v4 (encodage JSON), protégée par jeton partagé.
   * ChirpStack ajoute `?event=up|join|status|...` ; les « up » portent des
   * mesures, les « txack », « ack » et « log » font avancer les ordres envoyés.
   */
  @Public()
  @UseGuards(ChirpstackTokenGuard)
  @Post('chirpstack')
  @HttpCode(202)
  async chirpstack(
    @Query('event') event: string | undefined,
    @Body() body: unknown,
  ) {
    if (isChirpstackDownlinkEvent(event)) {
      const matched = await this.downlinks.emit({
        kind: 'chirpstack',
        event,
        body,
      });
      return { accepted: matched };
    }
    if (event && event !== 'up') {
      return { accepted: false, reason: `événement ${event} ignoré` };
    }
    const { message, result } = await this.ingest.fromChirpstack(body);
    return { accepted: result.stored, result, message };
  }

  /**
   * Envoi direct en JSON (objets cellulaires, passerelles industrielles, scripts),
   * avec la clé API du locataire de l'objet (`X-API-Key`).
   */
  @Post('direct')
  @HttpCode(202)
  async direct(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    if (!canIngest(p)) {
      throw new ForbiddenException(
        'envoi direct : utiliser une clé API (X-API-Key) ou un client OAuth2 avec le droit ingest',
      );
    }
    const { message, result } = await this.ingest.fromDirect(body, 'http', {
      tenantId: p.tenantId,
    });
    return { accepted: result.stored, result, message };
  }

  /**
   * Trame LoRaWAN d'un serveur réseau tiers (TTN, serveur de TP…), au format
   * standard SinusIoT, avec la clé API du locataire (`X-API-Key`). L'objet est
   * déclaré dans SinusIoT avec la source `lns` et son DevEUI.
   */
  @Post('lorawan')
  @HttpCode(202)
  async lorawan(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    if (!canIngest(p)) {
      throw new ForbiddenException(
        'serveur réseau tiers : utiliser une clé API (X-API-Key) ou un client OAuth2 avec le droit ingest',
      );
    }
    const { message, result } = await this.ingest.fromLns(body, {
      tenantId: p.tenantId,
    });
    return { accepted: result.stored, result, message };
  }
}
