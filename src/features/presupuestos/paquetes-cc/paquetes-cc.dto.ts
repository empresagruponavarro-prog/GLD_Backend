import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class PaquetesCcQueryDto {
  @ApiProperty({ example: 197, description: 'Centro de costo (obra)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_centro_costo: number;
}

export class PaqueteCcDto {
  @ApiProperty({ description: 'ppto_paquete.id' }) id: number;
  @ApiProperty({ example: 'PQ-01' }) codigo: string;
  @ApiProperty({ example: 'DRYWALL' }) nombre: string;
  @ApiProperty({ example: 'PPTO-2026-001' }) presupuesto: string;
}
