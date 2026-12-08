/**
 * Position approchée d'un objet LoRaWAN à partir des passerelles qui
 * l'entendent : chaque passerelle donne une distance probable d'après le
 * RSSI (modèle de propagation log-distance), et l'estimation est le
 * barycentre des passerelles pondéré par l'inverse du carré de ces distances.
 *
 * Sans horodatage fin (TDOA), la précision est de l'ordre du kilomètre en
 * ville : l'estimation sert à retrouver un objet ou à vérifier sa position
 * déclarée, pas à le suivre.
 */

export interface HeardBy {
  gatewayId: string;
  latitude: number;
  longitude: number;
  /** RSSI moyen, en dBm. */
  rssi: number;
  frames: number;
}

export interface LocationEstimate {
  latitude: number;
  longitude: number;
  /** Rayon d'incertitude, en mètres. */
  radiusM: number;
  method: 'single-gateway' | 'weighted-centroid';
  gateways: number;
}

/** Puissance d'émission typique d'un objet (EU868), en dBm. */
const TX_POWER_DBM = 14;
/** Affaiblissement à 1 m à 868 MHz (espace libre), en dB. */
const PL_1M_DB = 31.2;
/** Exposant d'affaiblissement : 2 en espace libre, 2,7 en milieu semi-urbain. */
const PATH_LOSS_EXPONENT = 2.7;
const MIN_RADIUS_M = 200;
const MAX_RANGE_M = 15_000;
const EARTH_RADIUS_M = 6_371_000;

/** Distance probable (m) à la passerelle d'après le RSSI. */
export function rangeFromRssi(rssi: number): number {
  const d =
    10 ** ((TX_POWER_DBM - PL_1M_DB - rssi) / (10 * PATH_LOSS_EXPONENT));
  return Math.min(Math.max(d, MIN_RADIUS_M), MAX_RANGE_M);
}

/** Distance (m) entre deux points, formule de haversine. */
export function distanceM(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimateLocation(heard: HeardBy[]): LocationEstimate | null {
  const usable = heard.filter((g) => Number.isFinite(g.rssi) && g.frames > 0);
  if (usable.length === 0) return null;
  const ranges = usable.map((g) => rangeFromRssi(g.rssi));

  if (usable.length === 1) {
    return {
      latitude: usable[0].latitude,
      longitude: usable[0].longitude,
      radiusM: Math.round(ranges[0]),
      method: 'single-gateway',
      gateways: 1,
    };
  }

  // Pondération 1/d² : la passerelle la mieux reçue tire l'estimation vers elle.
  const weights = ranges.map((d) => 1 / (d * d));
  const total = weights.reduce((s, w) => s + w, 0);
  const latitude =
    usable.reduce((s, g, i) => s + g.latitude * weights[i], 0) / total;
  const longitude =
    usable.reduce((s, g, i) => s + g.longitude * weights[i], 0) / total;
  const point = { latitude, longitude };

  // Incertitude : au moins la portée de la passerelle la mieux reçue (le
  // barycentre ne sort pas du polygone des passerelles), davantage si les
  // distances au barycentre s'écartent des portées estimées.
  const misfit =
    usable.reduce(
      (s, g, i) => s + weights[i] * Math.abs(distanceM(point, g) - ranges[i]),
      0,
    ) / total;
  const radiusM = Math.max(MIN_RADIUS_M, misfit, Math.min(...ranges));

  return {
    latitude: Math.round(latitude * 1e6) / 1e6,
    longitude: Math.round(longitude * 1e6) / 1e6,
    radiusM: Math.round(radiusM),
    method: 'weighted-centroid',
    gateways: usable.length,
  };
}
