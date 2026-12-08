import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** Plages qu'un webhook ne doit pas viser : réseau interne, boucle locale, métadonnées cloud. */
const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
] as const)
  PRIVATE.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(net, prefix, 'ipv6');

export function isPrivateAddress(address: string): boolean {
  const v4mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (v4mapped) return PRIVATE.check(v4mapped[1], 'ipv4');
  const family = isIP(address);
  if (!family) return true;
  return PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export interface UrlPolicy {
  allowHttp: boolean;
  allowPrivate: boolean;
}

/** En production : HTTPS et adresses publiques seulement, sauf réglage contraire. */
export function urlPolicy(): UrlPolicy {
  const prod = process.env.NODE_ENV === 'production';
  return {
    allowHttp: !prod || process.env.WEBHOOK_ALLOW_HTTP === 'true',
    allowPrivate: !prod || process.env.WEBHOOK_ALLOW_PRIVATE === 'true',
  };
}

/** Message d'erreur si l'adresse est refusée, null si elle est acceptable. */
export function checkUrlSyntax(raw: string, policy: UrlPolicy): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'adresse invalide';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return 'adresse http(s) attendue';
  if (url.protocol === 'http:' && !policy.allowHttp)
    return 'adresse https:// obligatoire';
  if (url.username || url.password)
    return 'identifiants interdits dans l’adresse (utilisez la signature)';
  return null;
}

/**
 * Vérifie aussi la résolution DNS, au moment de l'enregistrement et avant
 * chaque envoi : un nom qui pointe vers le réseau interne est refusé.
 */
export async function checkUrl(
  raw: string,
  policy: UrlPolicy = urlPolicy(),
): Promise<string | null> {
  const syntax = checkUrlSyntax(raw, policy);
  if (syntax || policy.allowPrivate) return syntax;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '');
  try {
    const addresses = isIP(host)
      ? [{ address: host }]
      : await lookup(host, { all: true });
    if (addresses.some((a) => isPrivateAddress(a.address)))
      return 'adresse interne refusée';
  } catch {
    return `nom introuvable : ${host}`;
  }
  return null;
}
