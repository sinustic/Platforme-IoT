import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

/**
 * Envoi des SMS. Fournisseur choisi par SMS_PROVIDER :
 * - `log` (défaut) : le SMS est seulement écrit dans le journal (développement) ;
 * - `twilio` : API Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM).
 * Un agrégateur local (MTN, Moov…) s'ajoutera ici sans toucher au reste.
 */
@Injectable()
export class SmsSender {
  private readonly logger = new Logger('SMS');

  async send(to: string, text: string): Promise<void> {
    const provider = process.env.SMS_PROVIDER ?? 'log';
    if (provider === 'log') {
      this.logger.log(`→ ${to} : ${text}`);
      return;
    }
    if (provider === 'twilio') return this.twilio(to, text);
    throw new Error(`SMS_PROVIDER inconnu : ${provider}`);
  }

  private async twilio(to: string, text: string): Promise<void> {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM;
    if (!sid || !token || !from)
      throw new Error(
        'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN et TWILIO_FROM requis',
      );
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, From: from, Body: text }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(
        `Twilio ${res.status} : ${body.message ?? res.statusText}`,
      );
    }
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
