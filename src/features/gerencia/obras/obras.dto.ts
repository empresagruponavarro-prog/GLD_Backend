import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class RegistrarComercialDto {
  @ApiProperty({ example: 291403.75, description: 'Lo pactado con el cliente, sin IGV y en soles' })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999)
  monto: number;

  @ApiPropertyOptional({ example: 'CONTRATO 123-2026', description: 'Contrato, cotización u otro documento que respalda el monto' })
  @IsOptional() @IsString() @MaxLength(120)
  referencia?: string;

  @ApiPropertyOptional({ description: 'Obligatorio al cambiar un Comercial ya registrado' })
  @IsOptional() @IsString() @MaxLength(300)
  motivo?: string;
}

export class ComentarioPaqueteDto {
  @ApiProperty({ example: 'Se renegoció con el contratista', description: 'Vacío borra el comentario' })
  @IsString() @MaxLength(1000)
  comentario: string;
}
