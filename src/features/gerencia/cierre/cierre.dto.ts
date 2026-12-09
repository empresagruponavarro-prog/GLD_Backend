import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ReabrirMesDto {
  @ApiProperty({ example: 'Se corrigió una reclasificación', description: 'Obligatorio: queda en el historial del mes' })
  @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}
