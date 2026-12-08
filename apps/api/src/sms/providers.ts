/** Fournisseurs SMS utilisables par un locataire avec son propre compte. */
export interface TwilioConfig {
  provider: 'twilio';
  accountSid: string;
  authToken: string;
  from: string;
}

/**
 * Agrégateur générique en HTTP (MTN, Moov, Orange, autres) : l'adresse, un
 * en-tête d'authentification et un modèle de corps où {{to}}, {{text}} et
 * {{from}} sont remplacés.
 */
export interface HttpConfig {
  provider: 'http';
  url: string;
  headerName?: string;
  headerValue?: string;
  contentType: 'json' | 'form';
  body: string;
  from?: string;
}

export type SmsProviderConfig = TwilioConfig | HttpConfig;

const TIMEOUT = 10_000;

/** Remplit le modèle ; en JSON, les valeurs sont échappées pour rester du JSON valide. */
export function renderTemplate(
  template: string,
  values: Record<string, string>,
  contentType: 'json' | 'form',
): string {
  return template.replace(/\{\{\s*(to|text|from)\s*\}\}/g, (_m, k: string) => {
    const v = values[k] ?? '';
    return contentType === 'json'
      ? JSON.stringify(v).slice(1, -1)
      : encodeURIComponent(v);
  });
}

export async function sendTwilio(
  c: Pick<TwilioConfig, 'accountSid' | 'authToken' | 'from'>,
  to: string,
  text: string,
): Promise<void> {
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.accountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.accountSid}:${c.authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: c.from, Body: text }),
      signal: AbortSignal.timeout(TIMEOUT),
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Twilio ${res.status} : ${body.message ?? res.statusText}`);
  }
}

export async function sendHttp(
  c: HttpConfig,
  to: string,
  text: string,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type':
      c.contentType === 'json'
        ? 'application/json'
        : 'application/x-www-form-urlencoded',
  };
  if (c.headerName && c.headerValue) headers[c.headerName] = c.headerValue;
  const res = await fetch(c.url, {
    method: 'POST',
    headers,
    body: renderTemplate(
      c.body,
      { to, text, from: c.from ?? '' },
      c.contentType,
    ),
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT),
  });
  await res.body?.cancel().catch(() => undefined);
  if (!res.ok) throw new Error(`agrégateur SMS : réponse HTTP ${res.status}`);
}

export function sendWith(
  c: SmsProviderConfig,
  to: string,
  text: string,
): Promise<void> {
  return c.provider === 'twilio'
    ? sendTwilio(c, to, text)
    : sendHttp(c, to, text);
}
