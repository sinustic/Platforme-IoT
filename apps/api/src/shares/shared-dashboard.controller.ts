import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators.js';
import { SeriesQuery } from '../measurements/measurements.query.js';
import { SharesService } from './shares.service.js';

/**
 * Tableau de bord partagé, ouvert sans compte par son lien. Lecture seule :
 * objets choisis, dernières valeurs, courbes (90 jours au plus) et alertes en
 * cours. Lien inconnu : 404 ; lien expiré : 410.
 */
@ApiTags('Tableaux de bord partagés')
@Public()
@Controller('shared/:token')
export class SharedDashboardController {
  constructor(private readonly shares: SharesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  dashboard(@Param('token') token: string) {
    return this.shares.dashboard(token);
  }

  @Get('devices/:deviceId/series')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  series(
    @Param('token') token: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query() query: SeriesQuery,
  ) {
    return this.shares.series(token, deviceId, query);
  }
}
