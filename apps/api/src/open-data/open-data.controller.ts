import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators.js';
import { ExportQuery } from '../measurements/export.query.js';
import { ExportService } from '../measurements/export.service.js';
import { SeriesQuery } from '../measurements/measurements.query.js';
import { MeasurementsService } from '../measurements/measurements.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const license = () => ({
  name: process.env.OPEN_DATA_LICENSE ?? 'CC BY 4.0',
  url:
    process.env.OPEN_DATA_LICENSE_URL ??
    'https://creativecommons.org/licenses/by/4.0/deed.fr',
});

/**
 * Données ouvertes : objets dont le locataire a publié les mesures. Sans
 * authentification. Réutilisation libre selon la licence indiquée, en citant
 * le producteur (`producer`).
 */
@ApiTags('Données ouvertes')
@Public()
@Controller('open')
export class OpenDataController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly measurements: MeasurementsService,
    private readonly exporter: ExportService,
  ) {}

  private async publicDevice(id: string) {
    const device = await this.prisma.device.findFirst({
      where: { id, isPublic: true },
      include: { tenant: { select: { name: true } } },
    });
    if (!device) throw new NotFoundException('jeu de données introuvable');
    return device;
  }

  private view(d: Awaited<ReturnType<OpenDataController['publicDevice']>>) {
    return {
      id: d.id,
      name: d.name,
      producer: d.tenant.name,
      latitude: d.latitude,
      longitude: d.longitude,
      lastSeenAt: d.lastSeenAt,
    };
  }

  /** Catalogue : objets publics, producteur, position, licence. */
  @Get('devices')
  async list() {
    const devices = await this.prisma.device.findMany({
      where: { isPublic: true },
      include: { tenant: { select: { name: true } } },
      orderBy: [{ tenant: { name: 'asc' } }, { name: 'asc' }],
    });
    return { license: license(), devices: devices.map((d) => this.view(d)) };
  }

  /** Un objet public et ses dernières valeurs. */
  @Get('devices/:id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const device = await this.publicDevice(id);
    return {
      ...this.view(device),
      license: license(),
      latest: await this.measurements.latest(id),
    };
  }

  /** Série agrégée d'une grandeur (mêmes paramètres que la route authentifiée). */
  @Get('devices/:id/series')
  async series(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SeriesQuery,
  ) {
    await this.publicDevice(id);
    return this.measurements.series(id, query);
  }

  /** Mesures en CSV, un an au plus par requête. */
  @Get('devices/:id/export.csv')
  @ApiProduces('text/csv')
  async csv(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ExportQuery,
    @Res() res: Response,
  ) {
    await this.publicDevice(id);
    res.setHeader('Access-Control-Allow-Origin', '*');
    await this.exporter.streamCsv(
      res,
      { deviceId: id, publicOnly: true },
      q,
      'donnees-ouvertes',
    );
  }
}
