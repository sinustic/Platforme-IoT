import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  sendTwilio,
  sendWith,
  type SmsProviderConfig,
} from '../sms/providers.js';
import { open } from '../sms/secret-box.js';
import { checkUrl } from '../webhooks/webhook-url.js';

/** Le quota mensuel de SMS de la plateforme est atteint pour ce locataire. */
export class SmsQuotaError extends Error {}

export type SmsRoute = 'platform' | 'tenant';

/**
 * Envoi des SMS.
 *
 * Sans locataire (astreinte réseau) ou pour un locataire en mode PLATFORM :
 * fournisseur de la plateforme, choisi par SMS_PROVIDER (`log` par défaut,
 * le SMS est seulement journalisé ; `twilio` avec TWILIO_ACCOUNT_SID,
 * TWILIO_AUTH_TOKEN, TWILIO_FROM), dans la limite du quota mensuel du locataire.
 *
 * Pour un locataire en mode OWN : son propre compte (Twilio ou agrégateur
 * HTTP), sans quota. Un sous-espace utilise les réglages de son parent.
 */
@Injectable()
export class SmsSender {
  private readonly logger = new Logger('SMS');

  constructor(private readonly prisma: PrismaService) {}

  async send(to: string, text: string, tenantId?: string): Promise<SmsRoute> {
    if (tenantId) {
      const owner = await this.billingTenant(tenantId);
      if (owner.smsMode === 'OWN' && owner.smsProviderConfig) {
        const config = JSON.parse(
          open(owner.smsProviderConfig),
        ) as SmsProviderConfig;
        if (config.provider === 'http') {
          // Même garde que les webhooks : pas d'envoi vers le réseau interne.
          const problem = await checkUrl(config.url);
          if (problem) throw new Error(`agrégateur SMS : ${problem}`);
        }
        await sendWith(config, to, text);
        return 'tenant';
      }
      if (owner.smsQuotaMonthly !== null) {
        const used = await this.platformUsage(owner.id);
        if (used >= owner.smsQuotaMonthly)
          throw new SmsQuotaError(
            `quota SMS mensuel atteint (${owner.smsQuotaMonthly})`,
          );
      }
    }
    await this.platform(to, text);
    return 'platform';
  }

  /** Le locataire qui porte les réglages SMS : le parent pour un sous-espace. */
  async billingTenant(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      include: { parent: true },
    });
    return t.parent ?? t;
  }

  /** SMS envoyés ce mois-ci (UTC) par la plateforme, sous-espaces compris. */
  async platformUsage(ownerId: string, now = new Date()): Promise<number> {
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    return this.prisma.notification.count({
      where: {
        channel: 'SMS',
        ok: true,
        route: 'platform',
        sentAt: { gte: month },
        // Alertes, et envois d'essai rattachés à leur règle.
        OR: [
          {
            alert: { tenant: { OR: [{ id: ownerId }, { parentId: ownerId }] } },
          },
          {
            rule: { tenant: { OR: [{ id: ownerId }, { parentId: ownerId }] } },
          },
        ],
      },
    });
  }

  private async platform(to: string, text: string): Promise<void> {
    const provider = process.env.SMS_PROVIDER ?? 'log';
    if (provider === 'log') {
      this.logger.log(`→ ${to} : ${text}`);
      return;
    }
    if (provider === 'twilio') {
      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const authToken = process.env.TWILIO_AUTH_TOKEN;
      const from = process.env.TWILIO_FROM;
      if (!accountSid || !authToken || !from)
        throw new Error(
          'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN et TWILIO_FROM requis',
        );
      return sendTwilio({ accountSid, authToken, from }, to, text);
    }
    throw new Error(`SMS_PROVIDER inconnu : ${provider}`);
  }
}

/**
 * Envoi des e-mails par SMTP (SMTP_URL, ex. smtp://user:pass@smtp.exemple.com:587,
 * et MAIL_FROM). Sans SMTP_URL, l'e-mail est seulement écrit dans le journal.
 */
@Injectable()
export class EmailSender {
  private readonly logger = new Logger('E-mail');
  private transport?: Transporter;

  async send(to: string, subject: string, text: string): Promise<void> {
    const url = process.env.SMTP_URL;
    if (!url) {
      this.logger.log(`→ ${to} : ${subject}`);
      return;
    }
    this.transport ??= nodemailer.createTransport(url);
    await this.transport.sendMail({
      from: process.env.MAIL_FROM ?? 'SinusIoT <alertes@sinusiot.local>',
      to,
      subject,
      text,
    });
  }
}
