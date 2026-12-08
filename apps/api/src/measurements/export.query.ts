import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import type { CsvDialect } from './csv.js';

export class ExportQuery {
  /** Début (inclus), ISO 8601. Par défaut : 30 jours avant `to`. */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Fin (exclue), ISO 8601. Par défaut : maintenant. */
  @IsOptional()
  @IsDateString()
  to?: string;

  /** Limite l'export à une grandeur (ex. `temperature`). */
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  /** `comma` (défaut, CSV standard) ou `semicolon` (Excel en français). */
  @IsOptional()
  @IsIn(['comma', 'semicolon'])
  sep?: CsvDialect;
}
