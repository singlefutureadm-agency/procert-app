import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StatusRegistro } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { AtualizarAreaDto, CriarAreaDto } from './dto/area.dto';

const SELECT_AREA = {
  id: true,
  nome: true,
  cliente: true,
  status: true,
  _count: { select: { funcionarios: true } },
} satisfies Prisma.AreaSelect;

/** O que toda resposta que cita área devolve: o suficiente para o rótulo. */
export const SELECT_AREA_RESUMO = {
  id: true,
  nome: true,
} satisfies Prisma.AreaSelect;

/**
 * Confere uma lista de áreas antes de gravá-las numa trilha ou num cadastro.
 *
 * Função solta, e não método do service, porque quem chama está dentro da
 * própria transação (`tx`) e em módulos diferentes — trilhas e funcionários.
 * Sem ela a FK ainda barraria id inexistente, mas com o 409 genérico do filtro,
 * que não diz qual área nem por quê.
 *
 * `paraPessoa`: o vínculo de um funcionário não aceita a área do cliente — o
 * cliente não é gente da equipe.
 */
export async function conferirAreas(
  prisma: Prisma.TransactionClient | PrismaService,
  ids: (number | null | undefined)[],
  opcoes: { paraPessoa?: boolean } = {},
): Promise<void> {
  const unicos = [...new Set(ids.filter((id): id is number => !!id))];
  if (unicos.length === 0) return;

  const areas = await prisma.area.findMany({
    where: { id: { in: unicos } },
    select: { id: true, nome: true, cliente: true, status: true },
  });

  const faltando = unicos.filter((id) => !areas.some((a) => a.id === id));
  if (faltando.length) {
    throw new BadRequestException(`Área não encontrada: ${faltando.join(', ')}.`);
  }
  const inativas = areas.filter((a) => a.status !== StatusRegistro.ATIVO);
  if (inativas.length) {
    throw new BadRequestException(
      `Área inativa não pode ser escolhida: ${inativas.map((a) => a.nome).join(', ')}.`,
    );
  }
  if (opcoes.paraPessoa && areas.some((a) => a.cliente)) {
    throw new BadRequestException(
      'A área do cliente não recebe pessoas da equipe.',
    );
  }
}

/** Um item a conferir: a pessoa proposta e a área EFETIVA do item. */
export interface ResponsavelProposto {
  responsavelId?: number | null;
  /** Do item, ou da etapa quando o item não tem a sua. `null` = qualquer pessoa ativa. */
  areaId?: number | null;
  /** Nome do item, para a mensagem dizer qual linha recusou. */
  item: string;
}

/**
 * Confere quem fica responsável por itens do checklist: a pessoa existe, está
 * ATIVA e pertence à área efetiva do item. Item sem área aceita qualquer pessoa
 * ativa — não há régua para conferir.
 *
 * Uma consulta para o lote todo: a trilha manda dezenas de itens de uma vez.
 * Sem esta conferência a FK aceitaria qualquer funcionário, e "Carlos —
 * Qualidade" apareceria na tela para alguém que não é da Qualidade.
 */
export async function conferirResponsaveis(
  prisma: Prisma.TransactionClient | PrismaService,
  propostos: ResponsavelProposto[],
): Promise<void> {
  const comPessoa = propostos.filter(
    (p): p is ResponsavelProposto & { responsavelId: number } => !!p.responsavelId,
  );
  if (comPessoa.length === 0) return;

  // Em sequência, não `Promise.all`: dentro de transação interativa o cliente
  // é um só, e as duas consultas seriam enfileiradas de qualquer forma.
  const pessoas = await prisma.funcionario.findMany({
    where: { id: { in: [...new Set(comPessoa.map((p) => p.responsavelId))] } },
    select: { id: true, nome: true, status: true, areas: { select: { areaId: true } } },
  });
  const areas = await prisma.area.findMany({
    where: { id: { in: comPessoa.map((p) => p.areaId).filter((a): a is number => !!a) } },
    select: { id: true, nome: true },
  });

  for (const proposto of comPessoa) {
    const pessoa = pessoas.find((f) => f.id === proposto.responsavelId);
    if (!pessoa) {
      throw new BadRequestException(
        `Funcionário ${proposto.responsavelId} não encontrado (item "${proposto.item}").`,
      );
    }
    if (pessoa.status !== StatusRegistro.ATIVO) {
      throw new BadRequestException(
        `${pessoa.nome} está inativo e não pode ficar responsável pelo item "${proposto.item}".`,
      );
    }
    if (proposto.areaId && !pessoa.areas.some((v) => v.areaId === proposto.areaId)) {
      const area = areas.find((a) => a.id === proposto.areaId)?.nome ?? proposto.areaId;
      throw new BadRequestException(
        `${pessoa.nome} não faz parte da área "${area}" e não pode ficar responsável ` +
          `pelo item "${proposto.item}". Inclua a pessoa na área pelo cadastro dela, em Equipe interna.`,
      );
    }
  }
}

/**
 * Áreas de cada pessoa ATIVA entre `ids` — a base de `sugestaoValida`.
 *
 * Quem saiu da equipe não entra no mapa: é assim que a sugestão de alguém
 * desativado deixa de ser copiada.
 */
export async function vinculosAtivos(
  prisma: Prisma.TransactionClient | PrismaService,
  ids: (number | null | undefined)[],
): Promise<Map<number, number[]>> {
  const unicos = [...new Set(ids.filter((id): id is number => !!id))];
  if (unicos.length === 0) return new Map();
  const pessoas = await prisma.funcionario.findMany({
    where: { id: { in: unicos }, status: StatusRegistro.ATIVO },
    select: { id: true, areas: { select: { areaId: true } } },
  });
  return new Map(pessoas.map((p) => [p.id, p.areas.map((v) => v.areaId)]));
}

/**
 * A sugestão da trilha, se ela ainda vale; senão `null`.
 *
 * A trilha é imutável em uso e a equipe muda: a pessoa sugerida pode ter saído
 * da área ou sido desativada depois. Copiar assim mesmo faria o processo NASCER
 * com um responsável que a própria régua recusaria — e "Carlos — Qualidade"
 * na tela para quem não é mais da Qualidade. Melhor nascer sem ninguém, que a
 * tela diz e a equipe resolve no checklist.
 */
export function sugestaoValida(
  vinculos: Map<number, number[]>,
  responsavelId: number | null | undefined,
  areaId: number | null | undefined,
): number | null {
  if (!responsavelId) return null;
  const areas = vinculos.get(responsavelId);
  if (!areas) return null;
  return !areaId || areas.includes(areaId) ? responsavelId : null;
}

/**
 * Áreas de trabalho da equipe. Ver `Area` no schema.
 *
 * Exclusão só de área sem uso: trilha e checklist guardam a área como FK
 * `Restrict`, e apagar a linha reescreveria o histórico de quem fez o quê. Para
 * tirar uma área de circulação, desativa-se.
 */
@Injectable()
export class AreasService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Todas as áreas, com quantas pessoas cada uma tem.
   *
   * Sem paginação de propósito: é catálogo curto (as seletoras da trilha e do
   * cadastro precisam da lista inteira), como o de estados.
   */
  listar(apenasAtivas = false) {
    return this.prisma.area.findMany({
      where: apenasAtivas ? { status: StatusRegistro.ATIVO } : undefined,
      select: SELECT_AREA,
      orderBy: [{ cliente: 'desc' }, { nome: 'asc' }],
    });
  }

  /**
   * Quem pode ficar responsável por um item desta área: só gente ATIVA, porque
   * é a lista de escolha. Quem saiu continua aparecendo onde já foi escolhido.
   */
  async listarFuncionarios(id: number) {
    await this.buscar(id);
    return this.prisma.funcionario.findMany({
      where: { status: StatusRegistro.ATIVO, areas: { some: { areaId: id } } },
      select: { id: true, nome: true },
      orderBy: { nome: 'asc' },
    });
  }

  async criar(dto: CriarAreaDto) {
    await this.garantirNomeLivre(dto.nome);
    return this.prisma.area.create({ data: { nome: dto.nome }, select: SELECT_AREA });
  }

  async atualizar(id: number, dto: AtualizarAreaDto) {
    const area = await this.buscar(id);

    if (dto.status === StatusRegistro.INATIVO && area.cliente) {
      throw new BadRequestException(
        'A área do cliente não pode ser desativada: ela marca as etapas que dependem dele.',
      );
    }
    if (dto.nome && dto.nome.toLowerCase() !== area.nome.toLowerCase()) {
      await this.garantirNomeLivre(dto.nome, id);
    }

    return this.prisma.area.update({ where: { id }, data: dto, select: SELECT_AREA });
  }

  async remover(id: number): Promise<void> {
    const area = await this.buscar(id);
    if (area.cliente) {
      throw new BadRequestException('A área do cliente não pode ser excluída.');
    }

    const [etapas, microModelo, microProcesso] = await this.prisma.$transaction([
      this.prisma.modeloEtapa.count({ where: { areaId: id } }),
      this.prisma.modeloMicroEtapa.count({ where: { areaId: id } }),
      this.prisma.microEtapaCertificacao.count({ where: { areaId: id } }),
    ]);
    if (etapas + microModelo + microProcesso > 0) {
      throw new ConflictException(
        `A área "${area.nome}" está em uso em trilhas ou processos. ` +
          'Desative-a em vez de excluir, para preservar o histórico.',
      );
    }

    // O vínculo com pessoas cai junto (Cascade): sem a área, ele não significa nada.
    await this.prisma.area.delete({ where: { id } });
  }

  private async buscar(id: number) {
    const area = await this.prisma.area.findUnique({ where: { id } });
    if (!area) throw new NotFoundException(`Área ${id} não encontrada.`);
    return area;
  }

  /** Nome único sem caixa: "Qualidade" e "qualidade" seriam a mesma área na tela. */
  private async garantirNomeLivre(nome: string, ignorarId?: number) {
    const existente = await this.prisma.area.findFirst({
      where: {
        nome: { equals: nome, mode: 'insensitive' },
        ...(ignorarId ? { id: { not: ignorarId } } : {}),
      },
      select: { id: true },
    });
    if (existente) {
      throw new ConflictException(`Já existe uma área chamada "${nome}".`);
    }
  }
}
