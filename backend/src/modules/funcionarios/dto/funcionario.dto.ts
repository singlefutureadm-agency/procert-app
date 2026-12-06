import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Role, StatusRegistro } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';

import { PaginacaoDto } from '../../../common/dto/paginacao.dto';
import { PessoaBaseDto } from '../../../common/dto/pessoa-base.dto';
import { SENHA_MENSAGEM, SENHA_REGEX } from '../../../common/utils/senha.util';

/** Papéis válidos para a equipe interna (CLIENTE não entra aqui). */
export const ROLES_EQUIPE = [Role.ADMIN, Role.FUNCIONARIO] as const;
export type RoleEquipe = (typeof ROLES_EQUIPE)[number];

export class CriarFuncionarioDto extends PessoaBaseDto {
  @ApiProperty({ example: 'SenhaForte2026' })
  @IsString()
  @Matches(SENHA_REGEX, { message: SENHA_MENSAGEM })
  senha!: string;

  @ApiProperty({ enum: ROLES_EQUIPE, default: Role.FUNCIONARIO })
  @IsIn(ROLES_EQUIPE as unknown as string[], {
    message: 'O papel deve ser ADMIN ou FUNCIONARIO.',
  })
  role!: RoleEquipe;

  /**
   * Áreas em que a pessoa trabalha (ids de `/areas`). Vale para ADMIN e
   * FUNCIONARIO. Na edição, a lista enviada SUBSTITUI a atual; omitida, não
   * mexe. Área é eixo de trabalho, não de acesso — não muda o que a pessoa
   * alcança no sistema.
   */
  @ApiPropertyOptional({ type: [Number], example: [2, 3] })
  @IsOptional()
  @IsArray()
  @ArrayUnique({ message: 'A mesma área apareceu duas vezes.' })
  @ArrayMaxSize(50)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  areaIds?: number[];
}

export class AtualizarFuncionarioDto extends PartialType(
  OmitType(CriarFuncionarioDto, ['senha'] as const),
) {
  @ApiPropertyOptional({ description: 'Envie apenas para trocar a senha' })
  @IsOptional()
  @IsString()
  @Matches(SENHA_REGEX, { message: SENHA_MENSAGEM })
  senha?: string;
}

export class ListarFuncionariosDto extends PaginacaoDto {
  @ApiPropertyOptional({ enum: StatusRegistro, default: StatusRegistro.ATIVO })
  @IsOptional()
  @IsEnum(StatusRegistro)
  status?: StatusRegistro;

  @ApiPropertyOptional({
    enum: ROLES_EQUIPE,
    description: 'Filtra por papel. Omitido, retorna toda a equipe.',
  })
  @IsOptional()
  @IsIn(ROLES_EQUIPE as unknown as string[])
  role?: RoleEquipe;
}
