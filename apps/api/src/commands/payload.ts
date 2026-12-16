/** Taille maximale d'une charge d'ordre (LoRaWAN : 242 octets au débit le plus rapide). */
export const MAX_PAYLOAD_BYTES = 242;

export const PARAM_TYPES = ['u8', 'u16', 'u32', 'i8', 'i16', 'i32'] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

/** Paramètre numérique d'un modèle d'ordre, ajouté après le début de la charge. */
export interface CommandParam {
  label: string;
  unit?: string | null;
  type: ParamType;
  min: number;
  max: number;
}

const RANGE: Record<ParamType, [number, number, number]> = {
  // [taille en octets, minimum, maximum]
  u8: [1, 0, 0xff],
  u16: [2, 0, 0xffff],
  u32: [4, 0, 0xffffffff],
  i8: [1, -0x80, 0x7f],
  i16: [2, -0x8000, 0x7fff],
  i32: [4, -0x80000000, 0x7fffffff],
};

export class PayloadError extends Error {}

/** Hexadécimal sans séparateurs ni préfixe, en minuscules ; vide accepté. */
export function normalizeHex(hex: string): string {
  const h = hex
    .replace(/^0x/i, '')
    .replace(/[\s:-]/g, '')
    .toLowerCase();
  if (!/^([0-9a-f]{2})*$/.test(h))
    throw new PayloadError(
      'charge invalide : un nombre pair de caractères hexadécimaux est attendu',
    );
  if (h.length / 2 > MAX_PAYLOAD_BYTES)
    throw new PayloadError(
      `charge trop longue (${MAX_PAYLOAD_BYTES} octets au plus)`,
    );
  return h;
}

/** Vérifie la cohérence d'un paramètre de modèle (bornes dans le type). */
export function checkParam(p: CommandParam): void {
  const [, lo, hi] = RANGE[p.type];
  if (!Number.isInteger(p.min) || !Number.isInteger(p.max))
    throw new PayloadError('bornes du paramètre : nombres entiers attendus');
  if (p.min > p.max)
    throw new PayloadError(
      'bornes du paramètre : minimum supérieur au maximum',
    );
  if (p.min < lo || p.max > hi)
    throw new PayloadError(
      `bornes du paramètre hors du type ${p.type} (${lo} à ${hi})`,
    );
}

/** Code la valeur en gros-boutiste (octet de poids fort en premier). */
export function encodeValue(p: CommandParam, value: number): string {
  if (!Number.isInteger(value))
    throw new PayloadError(`${p.label} : nombre entier attendu`);
  if (value < p.min || value > p.max)
    throw new PayloadError(
      `${p.label} : valeur entre ${p.min} et ${p.max} attendue`,
    );
  const [size] = RANGE[p.type];
  const buf = Buffer.alloc(size);
  if (p.type.startsWith('u')) buf.writeUIntBE(value, 0, size);
  else buf.writeIntBE(value, 0, size);
  return buf.toString('hex');
}

/** Charge complète d'un modèle : début fixe, puis valeur codée s'il y a un paramètre. */
export function buildPayload(
  template: { payloadHex: string; param: CommandParam | null },
  value: number | undefined | null,
): string {
  if (!template.param) {
    if (value !== undefined && value !== null)
      throw new PayloadError('ce modèle d’ordre ne prend pas de valeur');
    return template.payloadHex;
  }
  if (value === undefined || value === null)
    throw new PayloadError(`${template.param.label} : valeur manquante`);
  return normalizeHex(template.payloadHex + encodeValue(template.param, value));
}
