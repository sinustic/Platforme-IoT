import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsQuotaError, SmsSender } from '../alerts/senders.js';
import { checkUrl } from '../webhooks/webhook-url.js';
import type { SmsProviderConfig } from './providers.js';
import { open, seal } from './secret-box.js';
import type { UpdateSmsSettingsDto } from './sms-settings.dto.js';

/** Masque un secret : seuls les 4 derniers caractères restent visibles. */
export function mask(secret: string | undefined): string | null {
  if (!secret) return null;
  return secret.length <= 8 ? '••••' : `••••${secret.slice(-4)}`;
}

function maskConfig(c: SmsProviderConfig) {
  return c.provider === 'twilio'
    ? { ...c, authToken: mask(c.authToken) }
    : { ...c, headerValue: mask(c.headerValue) };
}

const TEST_INTERVAL_MS = 30_000;

@Injectable()
export class SmsSettingsService {
  private readonly lastTest = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsSender,
  ) {}

  private async load(id: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id },
      include: { parent: true },
    });
    if (!t) throw new NotFoundException('locataire introuvable');
    return t;
  }

  private config(sealed: string | null): SmsProviderConfig | null {
    return sealed ? (JSON.parse(open(sealed)) as SmsProviderConfig) : null;
  }

  /** Réglages, secrets masqués, et consommation du mois. */
  async get(id: string) {
    const t = await this.load(id);
    const owner = t.parent ?? t;
    const config = this.config(owner.smsProviderConfig);
    return {
      tenantId: t.id,
      inherited: t.parent ? { id: t.parent.id, name: t.parent.name } : null,
      mode: owner.smsMode,
      config: config ? maskConfig(config) : null,
      quotaMonthly: owner.smsQuotaMonthly,
      usedThisMonth: await this.sms.platformUsage(owner.id),
    };
  }

  async update(id: string, dto: UpdateSmsSettingsDto) {
    const t = await this.load(id);
    if (t.parentId)
      throw new ConflictException(
        'un sous-espace utilise les réglages SMS de son espace parent',
      );
    let sealed = t.smsProviderConfig;
    if (dto.mode === 'OWN') {
      const previous = this.config(t.smsProviderConfig);
      const config = this.build(dto, previous);
      if (config.provider === 'http') {
        const problem = await checkUrl(config.url);
        if (problem) throw new BadRequestException(`url : ${problem}`);
      }
      sealed = seal(JSON.stringify(config));
    }
    // En mode PLATFORM, le compte propre est conservé pour un retour ultérieur.
    await this.prisma.tenant.update({
      where: { id },
      data: { smsMode: dto.mode, smsProviderConfig: sealed },
    });
    return this.get(id);
  }

  private build(
    dto: UpdateSmsSettingsDto,
    previous: SmsProviderConfig | null,
  ): SmsProviderConfig {
    if (dto.provider === 'twilio') {
      const authToken =
        dto.authToken ??
        (previous?.provider === 'twilio' ? previous.authToken : undefined);
      if (!authToken) throw new BadRequestException('authToken requis');
      return {
        provider: 'twilio',
        accountSid: dto.accountSid!,
        authToken,
        from: dto.from!,
      };
    }
    const headerValue =
      dto.headerValue ??
      (previous?.provider === 'http' && previous.headerName === dto.headerName
        ? previous.headerValue
        : undefined);
    if (dto.headerName && !headerValue)
      throw new BadRequestException('headerValue requis avec headerName');
    return {
      provider: 'http',
      url: dto.url!,
      contentType: dto.contentType!,
      body: dto.body!,
      ...(dto.headerName ? { headerName: dto.headerName, headerValue } : {}),
      ...(dto.from ? { from: dto.from } : {}),
    };
  }

  /** Envoie un SMS d'essai par la route effective (non compté dans le quota). */
  async test(id: string, to: string) {
    const t = await this.load(id);
    const now = Date.now();
    const last = this.lastTest.get(t.id) ?? 0;
    if (now - last < TEST_INTERVAL_MS)
      throw new HttpException(
        'un essai toutes les 30 secondes au plus',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.lastTest.set(t.id, now);
    try {
      const route = await this.sms.send(
        to,
        `SinusIoT : SMS d'essai pour l'espace ${t.name}.`,
        t.id,
      );
      return { ok: true, route };
    } catch (e) {
      if (e instanceof SmsQuotaError) throw new ConflictException(e.message);
      return { ok: false, error: (e as Error).message };
    }
  }
}
