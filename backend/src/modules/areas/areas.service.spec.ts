import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { StatusRegistro } from '@prisma/client';

import {
  AreasService,
  conferirAreas,
  conferirResponsaveis,
  sugestaoValida,
} from './areas.service';
import { PrismaService } from '../../prisma/prisma.service';
import { criarPrismaMock, PrismaMock } from '../../testing/prisma.mock';

const area = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  nome: `Área ${id}`,
  cliente: false,
  status: StatusRegistro.ATIVO,
  ...extra,
});

/**
 * `conferirAreas` decide o que pode ser gravado numa trilha ou num cadastro.
 * Sem ela a FK barraria id inexistente com o 409 genérico, e área inativa ou a
 * do cliente passariam caladas — a segunda colocaria "Cliente" como área de
 * uma pessoa da equipe.
 */
describe('conferirAreas', () => {
  let banco: PrismaMock;
  beforeEach(() => {
    banco = criarPrismaMock();
  });

  it('lista vazia não consulta o banco', async () => {
    await conferirAreas(banco.prisma as unknown as PrismaService, [undefined, null]);
    expect(banco.prisma.area.findMany).not.toHaveBeenCalled();
  });

  it('id inexistente → 400 nomeando o id', async () => {
    banco.prisma.area.findMany.mockResolvedValue([area(1)] as never);
    await expect(
      conferirAreas(banco.prisma as unknown as PrismaService, [1, 9]),
    ).rejects.toThrow('Área não encontrada: 9.');
  });

  it('área inativa → 400 com o nome', async () => {
    banco.prisma.area.findMany.mockResolvedValue([
      area(1, { nome: 'Auditor', status: StatusRegistro.INATIVO }),
    ] as never);
    await expect(
      conferirAreas(banco.prisma as unknown as PrismaService, [1]),
    ).rejects.toThrow('Área inativa não pode ser escolhida: Auditor.');
  });

  it('área do cliente serve para etapa, mas não para pessoa', async () => {
    banco.prisma.area.findMany.mockResolvedValue([area(1, { cliente: true })] as never);
    const prisma = banco.prisma as unknown as PrismaService;

    await expect(conferirAreas(prisma, [1])).resolves.toBeUndefined();
    await expect(conferirAreas(prisma, [1], { paraPessoa: true })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('repetidos viram uma consulta só, com ids únicos', async () => {
    banco.prisma.area.findMany.mockResolvedValue([area(2)] as never);
    await conferirAreas(banco.prisma as unknown as PrismaService, [2, 2, 2]);
    const where = banco.prisma.area.findMany.mock.calls[0][0]!.where as {
      id: { in: number[] };
    };
    expect(where.id.in).toEqual([2]);
  });
});

/**
 * A régua do responsável por item: existe, está ativo e é da área efetiva.
 * Quebrada, "Carlos — Qualidade" apareceria na tela para quem não é da
 * Qualidade, sem erro nenhum.
 */
describe('conferirResponsaveis', () => {
  let banco: PrismaMock;
  let prisma: PrismaService;
  const carlos = {
    id: 7,
    nome: 'Carlos',
    status: StatusRegistro.ATIVO,
    areas: [{ areaId: 3 }],
  };

  beforeEach(() => {
    banco = criarPrismaMock();
    prisma = banco.prisma as unknown as PrismaService;
    banco.prisma.area.findMany.mockResolvedValue([
      { id: 3, nome: 'Qualidade' },
      { id: 2, nome: 'Técnico' },
    ] as never);
  });

  it('sem pessoa proposta não consulta nada', async () => {
    await conferirResponsaveis(prisma, [{ responsavelId: null, areaId: 3, item: 'x' }]);
    expect(banco.prisma.funcionario.findMany).not.toHaveBeenCalled();
  });

  it('pessoa da área passa', async () => {
    banco.prisma.funcionario.findMany.mockResolvedValue([carlos] as never);
    await expect(
      conferirResponsaveis(prisma, [{ responsavelId: 7, areaId: 3, item: 'Receber amostra' }]),
    ).resolves.toBeUndefined();
  });

  it('pessoa de OUTRA área → 400 nomeando pessoa, área e item', async () => {
    banco.prisma.funcionario.findMany.mockResolvedValue([carlos] as never);
    await expect(
      conferirResponsaveis(prisma, [{ responsavelId: 7, areaId: 2, item: 'Executar ensaio' }]),
    ).rejects.toThrow('Carlos não faz parte da área "Técnico"');
  });

  it('item sem área aceita qualquer pessoa ativa', async () => {
    banco.prisma.funcionario.findMany.mockResolvedValue([{ ...carlos, areas: [] }] as never);
    await expect(
      conferirResponsaveis(prisma, [{ responsavelId: 7, areaId: null, item: 'x' }]),
    ).resolves.toBeUndefined();
  });

  it('pessoa inativa ou inexistente → 400', async () => {
    banco.prisma.funcionario.findMany.mockResolvedValue([
      { ...carlos, status: StatusRegistro.INATIVO },
    ] as never);
    await expect(
      conferirResponsaveis(prisma, [{ responsavelId: 7, areaId: 3, item: 'x' }]),
    ).rejects.toThrow('inativo');

    banco.prisma.funcionario.findMany.mockResolvedValue([] as never);
    await expect(
      conferirResponsaveis(prisma, [{ responsavelId: 7, areaId: 3, item: 'x' }]),
    ).rejects.toThrow('não encontrado');
  });
});

/**
 * A sugestão da trilha é copiada só se ainda vale. Copiada às cegas, todo
 * processo novo nasceria com alguém que saiu da área ou da equipe.
 */
describe('sugestaoValida', () => {
  // Carlos (7) é da Qualidade (3); quem está fora do mapa está inativo.
  const vinculos = new Map([[7, [3]]]);

  it('pessoa ativa da área efetiva → mantida', () => {
    expect(sugestaoValida(vinculos, 7, 3)).toBe(7);
  });
  it('item sem área → qualquer pessoa ativa', () => {
    expect(sugestaoValida(vinculos, 7, null)).toBe(7);
  });
  it('saiu da área → null', () => {
    expect(sugestaoValida(vinculos, 7, 2)).toBeNull();
  });
  it('inativa (fora do mapa) → null', () => {
    expect(sugestaoValida(vinculos, 8, 3)).toBeNull();
  });
  it('sem sugestão → null', () => {
    expect(sugestaoValida(vinculos, null, 3)).toBeNull();
  });
});

describe('AreasService', () => {
  let banco: PrismaMock;
  let servico: AreasService;

  beforeEach(() => {
    banco = criarPrismaMock();
    servico = new AreasService(banco.prisma as unknown as PrismaService);
  });

  it('nome repetido, mesmo com outra caixa → 409', async () => {
    banco.prisma.area.findFirst.mockResolvedValue({ id: 3 } as never);
    await expect(servico.criar({ nome: 'qualidade' })).rejects.toThrow(ConflictException);
    const where = banco.prisma.area.findFirst.mock.calls[0][0]!.where as {
      nome: { mode: string };
    };
    expect(where.nome.mode).toBe('insensitive');
  });

  it('a área do cliente não se desativa nem se exclui', async () => {
    banco.prisma.area.findUnique.mockResolvedValue(area(1, { cliente: true }) as never);

    await expect(
      servico.atualizar(1, { status: StatusRegistro.INATIVO }),
    ).rejects.toThrow(BadRequestException);
    await expect(servico.remover(1)).rejects.toThrow(BadRequestException);
    expect(banco.prisma.area.delete).not.toHaveBeenCalled();
  });

  it('área em uso em trilha ou processo não se exclui → 409', async () => {
    // Apagar reescreveria o histórico de quem fez o quê; a saída é desativar.
    banco.prisma.area.findUnique.mockResolvedValue(area(2) as never);
    banco.prisma.modeloEtapa.count.mockResolvedValue(0 as never);
    banco.prisma.modeloMicroEtapa.count.mockResolvedValue(0 as never);
    banco.prisma.microEtapaCertificacao.count.mockResolvedValue(4 as never);

    await expect(servico.remover(2)).rejects.toThrow(ConflictException);
    expect(banco.prisma.area.delete).not.toHaveBeenCalled();
  });

  it('área sem uso se exclui', async () => {
    banco.prisma.area.findUnique.mockResolvedValue(area(2) as never);
    banco.prisma.modeloEtapa.count.mockResolvedValue(0 as never);
    banco.prisma.modeloMicroEtapa.count.mockResolvedValue(0 as never);
    banco.prisma.microEtapaCertificacao.count.mockResolvedValue(0 as never);

    await servico.remover(2);
    expect(banco.prisma.area.delete).toHaveBeenCalledWith({ where: { id: 2 } });
  });

  it('id inexistente → 404', async () => {
    banco.prisma.area.findUnique.mockResolvedValue(null as never);
    await expect(servico.remover(99)).rejects.toThrow(NotFoundException);
  });
});
