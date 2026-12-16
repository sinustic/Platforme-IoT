/**
 * Grille de la carte de couverture : des carrés d'environ `sizeM` mètres de
 * côté. La hauteur d'une maille est fixe en degrés de latitude ; sa largeur
 * en degrés de longitude est corrigée par le cosinus de la latitude de sa
 * rangée, pour garder des mailles carrées au sol. La requête SQL du service
 * applique exactement les mêmes formules (voir `CELL_SQL`).
 */

/** Mètres par degré de latitude (sphère de 6 371 km). */
export const M_PER_DEG = 111_320;

/** Tailles de maille proposées, en mètres. */
export const CELL_SIZES = [50, 100, 250, 500, 1000] as const;
export type CellSize = (typeof CELL_SIZES)[number];

export interface Cell {
  row: number;
  col: number;
}

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export const latStep = (sizeM: number) => sizeM / M_PER_DEG;

/** Largeur d'une maille en degrés de longitude, pour une rangée donnée. */
export function lonStep(row: number, sizeM: number): number {
  const step = latStep(sizeM);
  const cos = Math.cos(((row + 0.5) * step * Math.PI) / 180);
  return step / Math.max(cos, 0.01);
}

export function cellOf(lat: number, lon: number, sizeM: number): Cell {
  const row = Math.floor(lat / latStep(sizeM));
  return { row, col: Math.floor(lon / lonStep(row, sizeM)) };
}

export function cellBounds({ row, col }: Cell, sizeM: number): Bounds {
  const dLat = latStep(sizeM);
  const dLon = lonStep(row, sizeM);
  return {
    south: row * dLat,
    north: (row + 1) * dLat,
    west: col * dLon,
    east: (col + 1) * dLon,
  };
}

/** Noms de grandeurs reconnus comme latitude et longitude (dernier segment du nom). */
export const LAT_NAME = '(^|\\.)(latitude|lat)$';
export const LON_NAME = '(^|\\.)(longitude|lon|lng)$';
