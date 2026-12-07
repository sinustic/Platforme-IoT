import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class MeasurementsQuery {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  limit?: number;
}

export class SeriesQuery {
  @IsString()
  name: string;

  @IsDateString()
  from: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  /** Nombre de points visé (une agrégation par intervalle). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(2000)
  points?: number;
}
