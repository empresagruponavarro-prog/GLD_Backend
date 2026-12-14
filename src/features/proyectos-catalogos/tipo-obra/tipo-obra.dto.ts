import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class TipoObraDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'REFORZAMIENTO' }) nombre: string;
  @ApiProperty() activo: boolean;
  @ApiProperty() orden: number;
}

export class CreateTipoObraDto {
  @ApiProperty({ example: 'REFORZAMIENTO' }) @IsString() @IsNotEmpty() @MaxLength(80) @Transform(recortar) nombre: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Type(() => Number) orden?: number;
}

export class UpdateTipoObraDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) @Transform(recortar) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() activo?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Type(() => Number) orden?: number;
}
