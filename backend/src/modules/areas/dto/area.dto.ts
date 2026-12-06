import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StatusRegistro } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const aparar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * `cliente` NÃO entra no corpo: a única área do cliente nasce na migration, e
 * uma segunda criada pelo painel teria o mesmo significado fixo sem que nada no
 * sistema soubesse qual das duas é a verdadeira.
 */
export class CriarAreaDto {
  @ApiProperty({ example: 'Qualidade', maxLength: 80 })
  @Transform(aparar)
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome da área.' })
  @MaxLength(80)
  nome!: string;
}

export class AtualizarAreaDto {
  @ApiPropertyOptional({ example: 'Qualidade', maxLength: 80 })
  @IsOptional()
  @Transform(aparar)
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome da área.' })
  @MaxLength(80)
  nome?: string;

  @ApiPropertyOptional({
    enum: StatusRegistro,
    description:
      'INATIVO tira a área das listas de escolha sem apagar o que já aponta para ela.',
  })
  @IsOptional()
  @IsEnum(StatusRegistro)
  status?: StatusRegistro;
}
