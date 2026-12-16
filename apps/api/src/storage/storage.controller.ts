import { ApiTags } from '@nestjs/swagger';
import { Controller, Get } from '@nestjs/common';
import { AccessService } from '../auth/access.service.js';
import { CurrentPrincipal } from '../auth/decorators.js';
import type { Principal } from '../auth/principal.js';
import { StorageService } from './storage.service.js';

/** État du stockage des séries temporelles. Rôle : opérateur de la plateforme. */
@ApiTags('Exploitation')
@Controller('storage')
export class StorageController {
  constructor(
    private readonly storage: StorageService,
    private readonly access: AccessService,
  ) {}

  /** Taille, compression et durée de conservation par table, état des tâches de fond. */
  @Get()
  show(@CurrentPrincipal() p: Principal) {
    this.access.assertSuperAdmin(p);
    return this.storage.stats();
  }
}
