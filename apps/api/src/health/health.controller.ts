import { Controller, Get } from '@nestjs/common';

export const API_VERSION = '0.1.0';

/** État de l'API, utilisé par l'interface web et la supervision. */
@Controller('health')
export class HealthController {
  @Get()
  show() {
    return { status: 'ok', service: 'sinusiot-api', version: API_VERSION };
  }
}
