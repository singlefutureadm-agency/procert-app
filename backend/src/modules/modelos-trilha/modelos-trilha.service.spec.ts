import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FaseProcesso, TipoEtapa } from '@prisma/client';

import { conferirDefinicao, ModelosTrilhaService } from './modelos-trilha.service';
import { PrismaService } from '../../prisma/prisma.service';
import { criarPrismaMock, PrismaMock } from '../../testing/prisma.mock';

const TRILHA = 3;
const CATEGORIA = 7;

const etapaDoModelo = (
  nome: string,
  ordem: number,
  extra: Record<string, unknown> = {},
) => ({
  id: 900 + ordem,
  modeloTrilhaId: 80,
  nome,
  descricao: null,
  tipo: TipoEtapa.DOCUMENTAL,
  obrigatoria: true,
  areaId: null,
  fase: FaseProcesso.ABERTURA,
  prazoSlaHoras: null,
  exigeDocumento: false,
  // O checklist do catálogo. Vem como linhas de `ModeloMicroEtapa`, e é o que
  // a cópia para o processo lê.
  microEtapas: [] as { id: number; nome: string; ordem: number }[],
  ordem,
  ...extra,
});

describe('ModelosTrilhaService', () => {
  let servico: ModelosTrilhaService;
  let banco: PrismaMock;

  beforeEach(() => {
    jest.clearAllMocks();
    banco = criarPrismaMock();
    banco.prisma.trilha.findUnique.mockResolvedValue({
      id: TRILHA,
      nome: 'Trilha de material elétrico',
    } as never);

    servico = new ModelosTrilhaService(banco.prisma as unknown as PrismaService);
  });

  describe('criarVersao — cópia das etapas e encerramento da anterior', () => {
    const vigente = {
      id: 80,
      versao: 1,
      trilhaId: TRILHA,
      ativo: true,
      etapas: [
        etapaDoModelo('Análise documental', 1),
        etapaDoModelo('Ensaios laboratoriais', 2, {
          exigeDocumento: true,
          prazoSlaHoras: 15,
          descricao: 'Laudo do laboratório acreditado',
        }),
      ],
    };

    beforeEach(() => {
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue(vigente as never);
      banco.prisma.modeloTrilha.aggregate.mockResolvedValue({
        _max: { versao: 1 },
      } as never);
      banco.tx.modeloTrilha.create.mockResolvedValue({
        id: 90,
        versao: 2,
        etapas: [],
        _count: { processos: 0 },
      } as never);
    });

    it('sem `etapas` no payload, COPIA as da versão vigente preservando os atributos', async () => {
      await servico.criarVersao(TRILHA, {});

      const [{ data }] = banco.tx.modeloTrilha.create.mock.calls[0];
      const criadas = (data.etapas as { create: Array<Record<string, unknown>> })
        .create;

      expect(criadas).toEqual([
        expect.objectContaining({
          nome: 'Análise documental',
          obrigatoria: true,
          exigeDocumento: false,
          ordem: 1,
        }),
        expect.objectContaining({
          nome: 'Ensaios laboratoriais',
          exigeDocumento: true,
          prazoSlaHoras: 15,
          descricao: 'Laudo do laboratório acreditado',
          ordem: 2,
        }),
      ]);
      // Os ids da versão anterior NÃO são copiados: cada versão tem
      // `ModeloEtapa` próprias, e é por isso que a comparação entre versões é
      // feita por nome em `CertificacoesService`.
      expect(criadas[0]).not.toHaveProperty('id');
    });

    it('versionar preserva a área e a `fase` das etapas', async () => {
      // A cópia em `criarVersao` é campo a campo, e campo que ficar de fora
      // some SEM ERRO: a versão nova nasce com o default do schema
      // (área nula, fase ABERTURA) e a trilha "perde" a configuração em
      // silêncio. Só se descobre olhando a tela depois de publicar.
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue({
        ...vigente,
        etapas: [
          etapaDoModelo('Auditoria de fábrica', 1, {
            areaId: 4,
            fase: FaseProcesso.AMOSTRAGEM_AUDITORIA,
            // O responsável sugerido do item viaja junto: ficar de fora faria a
            // versão nova nascer sem ninguém, em silêncio.
            microEtapas: [
              {
                nome: 'Visitar fábrica',
                areaId: null,
                responsavelId: 7,
                prazoSlaHoras: null,
                exigeDocumento: false,
              },
            ],
          }),
          etapaDoModelo('Decisão de certificação', 2, {
            areaId: 5,
            fase: FaseProcesso.EMISSAO,
            prazoSlaHoras: 72,
          }),
        ],
      } as never);

      await servico.criarVersao(TRILHA, {});

      const [{ data }] = banco.tx.modeloTrilha.create.mock.calls[0];
      const criadas = (data.etapas as { create: Array<Record<string, unknown>> })
        .create;

      expect(criadas).toEqual([
        expect.objectContaining({
          nome: 'Auditoria de fábrica',
          areaId: 4,
          fase: FaseProcesso.AMOSTRAGEM_AUDITORIA,
          microEtapas: {
            create: [expect.objectContaining({ nome: 'Visitar fábrica', responsavelId: 7 })],
          },
        }),
        expect.objectContaining({
          nome: 'Decisão de certificação',
          areaId: 5,
          fase: FaseProcesso.EMISSAO,
          prazoSlaHoras: 72,
        }),
      ]);
    });

    it('encerra a versão anterior e cria a nova NA MESMA transação', async () => {
      await servico.criarVersao(TRILHA, {});

      expect(banco.tx.modeloTrilha.updateMany).toHaveBeenCalledWith({
        where: { trilhaId: TRILHA, ativo: true },
        data: { ativo: false, vigenteAte: expect.any(Date) },
      });

      // A categoria nunca pode ter duas versões vigentes: se o encerramento
      // ficasse fora do commit da criação, uma falha no meio deixaria duas.
      expect(banco.chamadasForaDaTransacao).toEqual([]);
      expect(banco.chamadasNaTransacao).toEqual([
        'modeloTrilha.updateMany',
        'modeloTrilha.create',
      ]);
    });

    it('numera a versão a partir do MAIOR `versao` da categoria', async () => {
      banco.prisma.modeloTrilha.aggregate.mockResolvedValue({
        _max: { versao: 7 },
      } as never);

      await servico.criarVersao(TRILHA, {});

      const [{ data }] = banco.tx.modeloTrilha.create.mock.calls[0];
      expect(data.versao).toBe(8);
      expect(data.ativo).toBe(true);
    });

    it('primeira versão da categoria nasce como 1', async () => {
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue(null as never);
      banco.prisma.modeloTrilha.aggregate.mockResolvedValue({
        _max: { versao: null },
      } as never);

      await servico.criarVersao(TRILHA, {
        etapas: [
          { nome: 'Análise documental', tipo: TipoEtapa.DOCUMENTAL, obrigatoria: true },
        ],
      });

      const [{ data }] = banco.tx.modeloTrilha.create.mock.calls[0];
      expect(data.versao).toBe(1);
      // Sem versão anterior não há o que encerrar.
      expect(banco.tx.modeloTrilha.updateMany).not.toHaveBeenCalled();
    });

    it('recusa versão sem etapas quando não há anterior para copiar', async () => {
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue(null as never);

      await expect(servico.criarVersao(TRILHA, {})).rejects.toThrow(
        new BadRequestException(
          'Informe as etapas da nova versão: não há versão anterior para copiar.',
        ),
      );
      expect(banco.transacoesAbertas).toBe(0);
    });

    it('etapas do payload são numeradas 1..N na ordem em que chegaram', async () => {
      await servico.criarVersao(TRILHA, {
        etapas: [
          { nome: 'Auditoria de fábrica', tipo: TipoEtapa.AUDITORIA_FABRICA, obrigatoria: true },
          { nome: 'Análise documental', tipo: TipoEtapa.DOCUMENTAL, obrigatoria: true },
          { nome: 'Decisão', tipo: TipoEtapa.DECISAO, obrigatoria: true },
        ],
      });

      const [{ data }] = banco.tx.modeloTrilha.create.mock.calls[0];
      const criadas = (data.etapas as { create: Array<Record<string, unknown>> })
        .create;
      expect(criadas.map((e) => [e.nome, e.ordem])).toEqual([
        ['Auditoria de fábrica', 1],
        ['Análise documental', 2],
        ['Decisão', 3],
      ]);
    });

    it('recusa trilha inexistente antes de qualquer escrita', async () => {
      banco.prisma.trilha.findUnique.mockResolvedValue(null as never);

      await expect(servico.criarVersao(999, {})).rejects.toThrow(
        new NotFoundException('Trilha 999 não encontrada.'),
      );
      expect(banco.transacoesAbertas).toBe(0);
    });
  });

  describe('imutabilidade da versão em uso', () => {
    it('substituirEtapas devolve 409 e orienta a versionar', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        _count: { processos: 12 },
      } as never);

      await expect(
        servico.substituirEtapas(80, {
          etapas: [
            { nome: 'Nova etapa', tipo: TipoEtapa.DOCUMENTAL, obrigatoria: true },
          ],
        }),
      ).rejects.toThrow(
        new ConflictException(
          'Esta versão já está em uso por 12 processo(s) e não pode ser alterada. ' +
            'Crie uma nova versão da trilha para mudar o processo.',
        ),
      );
      expect(banco.prisma.modeloEtapa.deleteMany).not.toHaveBeenCalled();
    });

    it('reordenarEtapas também é barrado em versão em uso', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        _count: { processos: 1 },
      } as never);

      await expect(
        servico.reordenarEtapas(80, { ordem: [901, 902] }),
      ).rejects.toThrow(ConflictException);
    });

    it('versão SEM processo vinculado continua editável', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 90,
        _count: { processos: 0 },
        etapas: [],
        trilha: { id: TRILHA },
      } as never);

      await servico.substituirEtapas(90, {
        etapas: [
          { nome: 'Análise documental', tipo: TipoEtapa.DOCUMENTAL, obrigatoria: true },
        ],
      });

      // Apagar e recriar precisa ser atômico: sem isso, uma falha no meio
      // deixaria a versão sem etapa nenhuma.
      expect(banco.transacoesAbertas).toBe(1);
      expect(banco.tx.modeloEtapa.deleteMany).toHaveBeenCalledWith({
        where: { modeloTrilhaId: 90 },
      });
    });

    it('`editavel` acompanha a contagem de processos', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        versao: 1,
        etapas: [],
        trilha: { id: TRILHA },
        _count: { processos: 4 },
      } as never);

      const modelo = await servico.buscarPorId(80);

      expect(modelo).toMatchObject({ totalProcessos: 4, editavel: false });
      expect(modelo).not.toHaveProperty('_count');
    });
  });

  describe('reordenarEtapas — validação', () => {
    beforeEach(() => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 90,
        versao: 2,
        etapas: [],
        trilha: { id: TRILHA },
        _count: { processos: 0 },
      } as never);
      banco.prisma.modeloEtapa.findMany.mockResolvedValue([
        { id: 901 },
        { id: 902 },
      ] as never);
    });

    it('recusa id que não pertence ao modelo', async () => {
      await expect(
        servico.reordenarEtapas(90, { ordem: [901, 999] }),
      ).rejects.toThrow(
        new BadRequestException(
          'Etapas que não pertencem a este modelo: 999.',
        ),
      );
    });

    it('recusa ordenação parcial', async () => {
      await expect(
        servico.reordenarEtapas(90, { ordem: [901] }),
      ).rejects.toThrow(
        new BadRequestException(
          'A ordenação precisa conter todas as etapas do modelo.',
        ),
      );
    });

    it('grava a nova ordem 1..N em transação', async () => {
      await servico.reordenarEtapas(90, { ordem: [902, 901] });

      expect(banco.prisma.modeloEtapa.update).toHaveBeenNthCalledWith(1, {
        where: { id: 902 },
        data: { ordem: 1 },
      });
      expect(banco.prisma.modeloEtapa.update).toHaveBeenNthCalledWith(2, {
        where: { id: 901 },
        data: { ordem: 2 },
      });
      expect(banco.transacoesAbertas).toBe(1);
    });
  });

  describe('resolverVigentePorCategoria', () => {
    /** Categoria vinculada à trilha do catálogo. */
    const categoriaVinculada = { trilhaId: TRILHA };

    it('resolve a versão ativa PELA TRILHA da categoria', async () => {
      const vigente = { id: 90, versao: 2, etapas: [etapaDoModelo('Análise', 1)] };
      banco.prisma.categoriaProcesso.findUnique.mockResolvedValue(
        categoriaVinculada as never,
      );
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue(vigente as never);

      await expect(servico.resolverVigentePorCategoria(CATEGORIA)).resolves.toBe(
        vigente,
      );

      // O salto categoria → trilha → versão é o que a mudança de modelo
      // introduziu. Sem ele o processo nasceria pela trilha errada — e como
      // toda categoria seguia a mesma trilha antes da migração, um teste que
      // só olhasse o resultado passaria sem provar nada.
      expect(banco.prisma.modeloTrilha.findFirst).toHaveBeenCalledWith({
        where: { trilhaId: TRILHA, ativo: true },
        include: {
          etapas: {
            orderBy: { ordem: 'asc' },
            // O checklist do catálogo vem junto: é ele que é copiado para o
            // processo na abertura da trilha.
            include: { microEtapas: { orderBy: { ordem: 'asc' } } },
          },
        },
        orderBy: { versao: 'desc' },
      });
    });

    it('recusa categoria inexistente', async () => {
      banco.prisma.categoriaProcesso.findUnique.mockResolvedValue(null as never);

      await expect(
        servico.resolverVigentePorCategoria(CATEGORIA),
      ).rejects.toThrow(NotFoundException);
      expect(banco.prisma.modeloTrilha.findFirst).not.toHaveBeenCalled();
    });

    it('recusa categoria SEM trilha vinculada, orientando a vincular', async () => {
      banco.prisma.categoriaProcesso.findUnique.mockResolvedValue({
        trilhaId: null,
      } as never);

      await expect(
        servico.resolverVigentePorCategoria(CATEGORIA),
      ).rejects.toThrow(
        new BadRequestException(
          'Esta categoria ainda não tem trilha vinculada. Vincule uma trilha do ' +
            'catálogo à categoria antes de submeter processos.',
        ),
      );
      // "Sem trilha" e "trilha sem versão" mandam o usuário a telas
      // diferentes; uma mensagem só para os dois casos manda para a errada.
      expect(banco.prisma.modeloTrilha.findFirst).not.toHaveBeenCalled();
    });

    it('recusa trilha vinculada sem versão vigente', async () => {
      banco.prisma.categoriaProcesso.findUnique.mockResolvedValue(
        categoriaVinculada as never,
      );
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue(null as never);

      await expect(
        servico.resolverVigentePorCategoria(CATEGORIA),
      ).rejects.toThrow(
        new BadRequestException(
          'A trilha desta categoria não tem uma versão vigente com etapas. ' +
            'Publique uma versão da trilha antes de submeter processos.',
        ),
      );
    });

    it('recusa versão vigente SEM etapas — processo não pode nascer sem trilha', async () => {
      banco.prisma.categoriaProcesso.findUnique.mockResolvedValue(
        categoriaVinculada as never,
      );
      banco.prisma.modeloTrilha.findFirst.mockResolvedValue({
        id: 90,
        versao: 2,
        etapas: [],
      } as never);

      await expect(
        servico.resolverVigentePorCategoria(CATEGORIA),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('definirVigente — voltar para uma versão anterior', () => {
    it('encerra a vigente e reabre a escolhida, zerando vigenteAte', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        trilhaId: TRILHA,
        ativo: false,
        versao: 1,
        etapas: [],
        _count: { etapas: 4, processos: 0 },
      } as never);

      await servico.definirVigente(80);

      expect(banco.prisma.modeloTrilha.updateMany).toHaveBeenCalledWith({
        where: { trilhaId: TRILHA, ativo: true },
        data: { ativo: false, vigenteAte: expect.any(Date) },
      });
      // `vigenteAte: null` é o ponto: a versão voltou ao ar, e uma data de
      // encerramento no passado faria todo relatório de vigência mentir.
      expect(banco.prisma.modeloTrilha.update).toHaveBeenCalledWith({
        where: { id: 80 },
        data: { ativo: true, vigenteAte: null },
      });
      expect(banco.transacoesAbertas).toBe(1);
    });

    it('recusa versão sem etapas', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        trilhaId: TRILHA,
        ativo: false,
        _count: { etapas: 0, processos: 0 },
      } as never);

      await expect(servico.definirVigente(80)).rejects.toThrow(
        BadRequestException,
      );
      expect(banco.transacoesAbertas).toBe(0);
    });

    it('é no-op quando a versão já é a vigente', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        trilhaId: TRILHA,
        ativo: true,
        versao: 1,
        etapas: [],
        _count: { etapas: 4, processos: 0 },
      } as never);

      await servico.definirVigente(80);

      expect(banco.prisma.modeloTrilha.updateMany).not.toHaveBeenCalled();
      expect(banco.transacoesAbertas).toBe(0);
    });
  });

  describe('removerVersao', () => {
    it('recusa excluir a ÚNICA versão da trilha', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        versao: 1,
        trilhaId: TRILHA,
        ativo: true,
        _count: { processos: 0 },
      } as never);
      banco.prisma.modeloTrilha.findMany.mockResolvedValue([] as never);

      await expect(servico.removerVersao(80)).rejects.toThrow(ConflictException);
      expect(banco.transacoesAbertas).toBe(0);
    });

    it('excluindo a vigente, a anterior assume no MESMO commit', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 81,
        versao: 2,
        trilhaId: TRILHA,
        ativo: true,
        _count: { processos: 0 },
      } as never);
      banco.prisma.modeloTrilha.findMany.mockResolvedValue([{ id: 80 }] as never);

      await servico.removerVersao(81);

      // Assertar em `tx`, e não no cliente base, é o que prova que a promoção
      // da anterior está DENTRO do commit: a trilha não pode ficar um instante
      // sequer sem versão vigente.
      expect(banco.tx.modeloTrilha.delete).toHaveBeenCalledWith({
        where: { id: 81 },
      });
      expect(banco.tx.modeloTrilha.update).toHaveBeenCalledWith({
        where: { id: 80 },
        data: { ativo: true, vigenteAte: null },
      });
      expect(banco.transacoesAbertas).toBe(1);
    });

    it('recusa excluir versão com processos', async () => {
      banco.prisma.modeloTrilha.findUnique.mockResolvedValue({
        id: 80,
        versao: 1,
        trilhaId: TRILHA,
        ativo: false,
        _count: { processos: 3 },
      } as never);

      await expect(servico.removerVersao(80)).rejects.toThrow(ConflictException);
    });
  });
});

/**
 * A tela reenvia a versão inteira ao salvar. O que já estava gravado não é
 * reconferido: uma área ou pessoa desativada depois travaria qualquer edição
 * da trilha por um motivo que ninguém escolheu agora.
 */
describe('conferirDefinicao — o que já estava gravado', () => {
  let banco: PrismaMock;
  let prisma: PrismaService;
  const etapas = [
    {
      nome: 'Ensaio',
      areaId: 9,
      microEtapas: [{ nome: 'Receber amostra', responsavelId: 7 }],
    },
  ] as never;

  beforeEach(() => {
    banco = criarPrismaMock();
    prisma = banco.prisma as unknown as PrismaService;
  });

  it('área e pessoa mantidas não são consultadas', async () => {
    await conferirDefinicao(prisma, etapas, [
      { areaId: 9, microEtapas: [{ areaId: null, responsavelId: 7 }] },
    ]);
    expect(banco.prisma.area.findMany).not.toHaveBeenCalled();
    expect(banco.prisma.funcionario.findMany).not.toHaveBeenCalled();
  });

  it('a mesma pessoa numa área NOVA é escolha nova e é conferida', async () => {
    banco.prisma.area.findMany.mockResolvedValue([
      { id: 9, nome: 'Técnico', cliente: false, status: 'ATIVO' },
    ] as never);
    banco.prisma.funcionario.findMany.mockResolvedValue([
      { id: 7, nome: 'Carlos', status: 'ATIVO', areas: [{ areaId: 3 }] },
    ] as never);
    await expect(
      conferirDefinicao(prisma, etapas, [
        { areaId: 3, microEtapas: [{ areaId: null, responsavelId: 7 }] },
      ]),
    ).rejects.toThrow('não faz parte da área "Técnico"');
  });
});
