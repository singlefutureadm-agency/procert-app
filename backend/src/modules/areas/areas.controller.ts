import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';

import { Roles } from '../../common/decorators/roles.decorator';
import { AreasService } from './areas.service';
import { AtualizarAreaDto, CriarAreaDto } from './dto/area.dto';

/**
 * Leitura aberta à equipe (as seletoras da trilha e do checklist precisam da
 * lista); escrita só do ADMIN. O CLIENTE não alcança nada daqui.
 */
@ApiTags('Áreas')
@ApiBearerAuth()
@Controller('areas')
@Roles(Role.ADMIN, Role.FUNCIONARIO)
export class AreasController {
  constructor(private readonly areas: AreasService) {}

  @Get()
  @ApiOperation({ summary: 'Lista as áreas, com quantas pessoas cada uma tem' })
  @ApiQuery({ name: 'apenasAtivas', required: false, type: Boolean })
  listar(
    @Query('apenasAtivas', new ParseBoolPipe({ optional: true }))
    apenasAtivas?: boolean,
  ) {
    return this.areas.listar(apenasAtivas ?? false);
  }

  @Get(':id/funcionarios')
  @ApiOperation({
    summary: 'Pessoas ATIVAS da área — quem pode ficar responsável por um item dela',
  })
  listarFuncionarios(@Param('id', ParseIntPipe) id: number) {
    return this.areas.listarFuncionarios(id);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Cria uma área' })
  criar(@Body() dto: CriarAreaDto) {
    return this.areas.criar(dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Renomeia, desativa ou reativa uma área' })
  atualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: AtualizarAreaDto) {
    return this.areas.atualizar(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Exclui uma área sem uso' })
  remover(@Param('id', ParseIntPipe) id: number) {
    return this.areas.remover(id);
  }
}
