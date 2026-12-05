import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { StatusCertificacao } from '@prisma/client';
import { mockDeep } from 'jest-mock-extended';

import {
  aprovacaoAutomaticaDoProcesso,
  MicroEtapasService,
} from './micro-etapas.service';
import { DocumentosCertificacaoService } from './documentos.service';
import { PrismaService } from '../../prisma/prisma.service';
import { criarPrismaMock, PrismaMock } from '../../testing/prisma.mock';
import { admin, cliente } from '../../testing/usuarios.fixture';

/**
 * A microetapa lida com a decisão mais sensível deste módulo: aprovar uma etapa
 * de certificação sem alguém clicar em "aprovar". Todo caso aqui existe para
 * que essa automação não contorne uma regra que a aprovação manual respeita.
 */
describe('MicroEtapasService', () => {
  let servico: MicroEtapasService;
  let banco: PrismaMock;
  let documentos: jest.Mocked<DocumentosCertificacaoService>;

  /** Microetapa com o processo em volta, do jeito que o service a consulta. */
  const microNoBanco = (extra: {
    concluida?: boolean;
    statusEtapa?: StatusCertificacao;
    /** `ModeloEtapa.exigeDocumento` — evidência da ETAPA, anexada pela equipe. */
    exigeDocumento?: boolean;
    /**
     * `MicroEtapaCertificacao.exigeDocumento` — o ITEM é um documento pedido
     * ao cliente. Campo DIFERENTE do de cima, e a confusão entre os dois é o
     * motivo de os dois aparecerem nomeados aqui.
     */
    itemPedeDocumento?: boolean;
    aprovacaoProcesso?: boolean | null;
    aprovacaoTrilha?: boolean;
    statusProcesso?: 'ATIVO' | 'INATIVO';
  } = {}) => ({
    id: 5,
    nome: 'Certificado de calibração',
    concluida: extra.concluida ?? false,
    exigeDocumento: extra.itemPedeDocumento ?? false,
    certificacaoId: 10,
    certificacao: {
      id: 10,
      status: extra.statusEtapa ?? StatusCertificacao.EM_ANDAMENTO,
      iniciadaEm: new Date('2026-09-01T08:00:00Z'),
      etapa: {
        nome: 'Ensaios laboratoriais',
        exigeDocumento: extra.exigeDocumento ?? false,
      },
      processo: {
        id: 1,
        canceladoEm: null,
        status: extra.statusProcesso ?? 'ATIVO',
        aprovacaoAutomatica: extra.aprovacaoProcesso ?? null,
        modeloTrilha: { aprovacaoAutomatica: extra.aprovacaoTrilha ?? true },
      },
    },
  });

  /** Resultado do `groupBy` que conta o checklist. */
  const checklist = (concluidas: number, pendentes: number) =>
    banco.prisma.microEtapaCertificacao.groupBy.mockResolvedValue([
      { concluida: true, _count: { _all: concluidas } },
      { concluida: false, _count: { _all: pendentes } },
    ] as never);

  beforeEach(() => {
    jest.clearAllMocks();
    banco = criarPrismaMock();
    documentos = mockDeep<DocumentosCertificacaoService>();
    documentos.etapasSemDocumento.mockResolvedValue([]);
    // A trava da aprovação relê o status sob `FOR UPDATE`; por padrão ele não
    // mudou desde a leitura (o EM_ANDAMENTO de `microNoBanco`).
    (banco.tx.$queryRaw as unknown as jest.Mock).mockResolvedValue([
      { status: StatusCertificacao.EM_ANDAMENTO },
    ]);

    servico = new MicroEtapasService(
      banco.prisma as unknown as PrismaService,
      documentos,
    );
  });

  /**
   * Quem cuida do item. Não é permissão — é endereçamento —, mas a régua da
   * área precisa valer, senão "Carlos — Qualidade" aparece para quem não é.
   */
  describe('definirResponsavel', () => {
    const micro = (areaItem: number | null, areaEtapa: number | null, cancelado = false) =>
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue({
        nome: 'Receber amostra',
        areaId: areaItem,
        certificacao: {
          etapa: { areaId: areaEtapa },
          processo: { canceladoEm: cancelado ? new Date() : null, status: 'ATIVO' },
        },
      } as never);
    const pessoa = (areaIds: number[]) =>
      banco.prisma.funcionario.findMany.mockResolvedValue([
        { id: 7, nome: 'Carlos', status: 'ATIVO', areas: areaIds.map((areaId) => ({ areaId })) },
      ] as never);

    beforeEach(() => {
      banco.prisma.area.findMany.mockResolvedValue([
        { id: 3, nome: 'Qualidade' },
        { id: 9, nome: 'Técnico' },
      ] as never);
    });

    it('CLIENTE → 403 sem consultar nada', async () => {
      await expect(servico.definirResponsavel(5, 7, cliente())).rejects.toThrow(
        ForbiddenException,
      );
      expect(banco.prisma.microEtapaCertificacao.findUnique).not.toHaveBeenCalled();
    });

    it('microetapa inexistente → 404', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(null as never);
      await expect(servico.definirResponsavel(5, 7, admin())).rejects.toThrow(
        NotFoundException,
      );
    });

    it('processo cancelado → 400 e não grava', async () => {
      micro(3, null, true);
      await expect(servico.definirResponsavel(5, 7, admin())).rejects.toThrow(
        BadRequestException,
      );
      expect(banco.prisma.microEtapaCertificacao.update).not.toHaveBeenCalled();
    });

    it('item sem área própria usa a da ETAPA', async () => {
      micro(null, 9);
      pessoa([3]);
      await expect(servico.definirResponsavel(5, 7, admin())).rejects.toThrow(
        'não faz parte da área "Técnico"',
      );
    });

    it('a área do item vence a da etapa', async () => {
      micro(3, 9);
      pessoa([3]);
      await servico.definirResponsavel(5, 7, admin());
      expect(banco.prisma.microEtapaCertificacao.update.mock.calls[0][0].data).toStrictEqual({
        responsavelId: 7,
      });
    });

    it('null desatribui — grava null, não undefined, e não consulta pessoa', async () => {
      micro(3, null);
      await servico.definirResponsavel(5, null, admin());
      expect(banco.prisma.funcionario.findMany).not.toHaveBeenCalled();
      expect(banco.prisma.microEtapaCertificacao.update.mock.calls[0][0].data).toStrictEqual({
        responsavelId: null,
      });
    });
  });

  describe('escopo', () => {
    it('CLIENTE não executa etapa, e nada é consultado', async () => {
      await expect(servico.alternar(5, true, cliente())).rejects.toThrow(
        ForbiddenException,
      );
      expect(banco.prisma.microEtapaCertificacao.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('marcação', () => {
    it('marcar grava autoria e data', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(1, 1);

      await servico.alternar(5, true, admin());

      const dados =
        banco.prisma.microEtapaCertificacao.update.mock.calls[0][0].data;
      expect(dados.concluida).toBe(true);
      expect(dados.concluidaEm).toBeInstanceOf(Date);
      expect(dados.concluidaPorNome).toBe('Ana Administradora');
    });

    it('desmarcar LIMPA a autoria', async () => {
      // Um nome ao lado de um item não concluído afirmaria que alguém o
      // concluiu — e a auditoria leria isso como verdade.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ concluida: true }) as never,
      );
      checklist(0, 2);

      await servico.alternar(5, false, admin());

      const dados =
        banco.prisma.microEtapaCertificacao.update.mock.calls[0][0].data;
      expect(dados.concluida).toBe(false);
      expect(dados.concluidaEm).toBeNull();
      expect(dados.concluidaPorId).toBeNull();
      expect(dados.concluidaPorNome).toBeNull();
    });

    it('recusa mexer no checklist de etapa já APROVADA', async () => {
      // O histórico afirma que a etapa foi avaliada com aquele conjunto
      // marcado. Mudá-lo depois faria o registro divergir do que sustentou a
      // aprovação.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ statusEtapa: StatusCertificacao.APROVADO }) as never,
      );

      await expect(servico.alternar(5, false, admin())).rejects.toThrow(
        BadRequestException,
      );
      expect(banco.prisma.microEtapaCertificacao.update).not.toHaveBeenCalled();
    });
  });

  describe('aprovação automática', () => {
    it('fechar o checklist aprova a etapa, com autoria de quem marcou', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ aprovacaoTrilha: true }) as never,
      );
      checklist(3, 0);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(true);
      expect(banco.tx.certificacaoProcesso.update).toHaveBeenCalledTimes(1);

      const historico = banco.tx.certificacaoHistorico.create.mock.calls[0][0].data;
      // "Sistema" seria mentira: a decisão foi de uma pessoa.
      expect(historico.alteradoPorNome).toBe('Ana Administradora');
      expect(historico.statusNovo).toBe(StatusCertificacao.APROVADO);
    });

    it('a aprovação grava o marco de conclusão junto', async () => {
      // Status sem `concluidaEm` é o estado que a constraint
      // `ck_certificacao_concluida_em` recusa no banco.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(2, 0);

      await servico.alternar(5, true, admin());

      const dados = banco.tx.certificacaoProcesso.update.mock.calls[0][0].data;
      expect(dados.status).toBe(StatusCertificacao.APROVADO);
      expect(dados.concluidaEm).toBeInstanceOf(Date);
    });

    it('marcar um item do MEIO não aprova', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(2, 1);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(false);
      expect(resultado.aviso).toBeNull();
      expect(banco.tx.certificacaoProcesso.update).not.toHaveBeenCalled();
    });

    it('DESMARCAR nunca aprova, mesmo com o resto todo marcado', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ concluida: true }) as never,
      );
      // Contagem irreal de propósito: mesmo que viesse "tudo concluído", o ato
      // foi desmarcar, e desmarcar não é candidato a aprovar.
      checklist(3, 0);

      const resultado = await servico.alternar(5, false, admin());

      expect(resultado.etapaAprovada).toBe(false);
      expect(banco.tx.certificacaoProcesso.update).not.toHaveBeenCalled();
    });

    it('etapa SEM checklist nunca é aprovada por este caminho', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      banco.prisma.microEtapaCertificacao.groupBy.mockResolvedValue([] as never);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(false);
      expect(resultado.total).toBe(0);
    });

    it('processo em aprovação MANUAL completa o checklist e não aprova', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ aprovacaoProcesso: false, aprovacaoTrilha: true }) as never,
      );
      checklist(3, 0);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(false);
      // O aviso é obrigatório: sem ele, marcar o último item não faz nada e
      // ninguém entende por quê.
      expect(resultado.aviso).toMatch(/manualmente/i);
      expect(banco.tx.certificacaoProcesso.update).not.toHaveBeenCalled();
    });

    it('exigeDocumento SEGURA a aprovação automática e explica', async () => {
      // A automação não pode furar a regra que `salvar()` protege: etapa que
      // exige evidência não é aprovada sem anexo, por caminho nenhum.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ exigeDocumento: true }) as never,
      );
      checklist(3, 0);
      documentos.etapasSemDocumento.mockResolvedValue(['Ensaios laboratoriais']);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(false);
      expect(resultado.aviso).toMatch(/evidência/i);
      expect(banco.tx.certificacaoProcesso.update).not.toHaveBeenCalled();
    });

    it('com evidência anexada, a etapa que exige documento aprova', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ exigeDocumento: true }) as never,
      );
      checklist(3, 0);
      documentos.etapasSemDocumento.mockResolvedValue([]);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(true);
    });

    it('status e histórico saem no MESMO commit', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(1, 0);

      await servico.alternar(5, true, admin());

      // Fora do commit, uma falha deixaria a etapa aprovada sem rastro de quem
      // a aprovou.
      expect(banco.chamadasNaTransacao).toEqual([
        '$queryRaw',
        'certificacaoProcesso.update',
        'certificacaoHistorico.create',
      ]);
      expect(banco.prisma.certificacaoProcesso.update).not.toHaveBeenCalled();
    });

    it('etapa alterada por outra pessoa entre a leitura e a aprovação NÃO é sobrescrita', async () => {
      // Reprovação gravada em paralelo virava APROVADO com statusAnterior
      // errado no histórico (auditoria de 17/11/2026).
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(2, 0);
      (banco.tx.$queryRaw as unknown as jest.Mock).mockResolvedValue([
        { status: StatusCertificacao.REPROVADO },
      ]);

      const resultado = await servico.alternar(5, true, admin());

      expect(resultado.etapaAprovada).toBe(false);
      expect(resultado.aviso).toMatch(/alterada por outra pessoa/i);
      expect(banco.tx.certificacaoProcesso.update).not.toHaveBeenCalled();
      expect(banco.tx.certificacaoHistorico.create).not.toHaveBeenCalled();
    });
  });

  describe('processo fora do fluxo', () => {
    it('processo INATIVO não aceita marcar', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ statusProcesso: 'INATIVO' }) as never,
      );

      await expect(servico.alternar(5, true, admin())).rejects.toThrow(
        BadRequestException,
      );
      expect(banco.prisma.microEtapaCertificacao.update).not.toHaveBeenCalled();
    });
  });

  /**
   * Item que PEDE documento ao cliente só se conclui com um envio ACEITO.
   *
   * A guarda recusa a marcação (400) em vez de devolver `aviso`, ao contrário
   * de todos os outros bloqueios deste service. A diferença é deliberada: o
   * `aviso` cobre "o checklist fechou e a etapa não aprovou", onde a marcação é
   * legítima. Aqui é a marcação que não pode valer — o item marcado afirma que
   * a equipe conferiu um arquivo que ela não conferiu.
   *
   * Nenhum destes casos gera erro sem a guarda: o item fica marcado, o
   * checklist fecha, e a etapa aprova sobre um documento pendente ou recusado.
   */
  describe('item que pede documento ao cliente', () => {
    it('não marca sem documento ACEITO', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ itemPedeDocumento: true }) as never,
      );
      documentos.temDocumentoAceito.mockResolvedValue(false);

      await expect(servico.alternar(5, true, admin())).rejects.toThrow(
        BadRequestException,
      );
      // E não grava nada: a recusa é antes da escrita.
      expect(banco.prisma.microEtapaCertificacao.update).not.toHaveBeenCalled();
    });

    it('a mensagem diz que aceitar o documento não marca o item', async () => {
      // Aceitar NÃO conclui — a conclusão segue sendo o ato de marcar. Prometer
      // o contrário faria a pessoa aceitar o arquivo e esperar.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ itemPedeDocumento: true }) as never,
      );
      documentos.temDocumentoAceito.mockResolvedValue(false);

      await expect(servico.alternar(5, true, admin())).rejects.toThrow(
        /não marca o item sozinho/,
      );
    });

    it('marca quando há documento ACEITO', async () => {
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ itemPedeDocumento: true }) as never,
      );
      documentos.temDocumentoAceito.mockResolvedValue(true);
      checklist(1, 1);

      await expect(servico.alternar(5, true, admin())).resolves.toMatchObject({
        etapaAprovada: false,
      });
      expect(banco.prisma.microEtapaCertificacao.update).toHaveBeenCalled();
    });

    it('DESMARCAR é sempre permitido, mesmo sem documento aceito', async () => {
      // É o caminho que a recusa de um documento já aceito manda usar: o 409 de
      // `avaliar` orienta a desmarcar o item antes. Se desmarcar também
      // exigisse aceite, não haveria saída — a recusa ficaria impossível.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco({ itemPedeDocumento: true, concluida: true }) as never,
      );
      checklist(0, 2);

      await expect(servico.alternar(5, false, admin())).resolves.toMatchObject({
        etapaAprovada: false,
      });
      expect(documentos.temDocumentoAceito).not.toHaveBeenCalled();
    });

    it('item que NÃO pede documento não consulta envio nenhum', async () => {
      // A guarda custa uma consulta; item comum não paga por ela.
      banco.prisma.microEtapaCertificacao.findUnique.mockResolvedValue(
        microNoBanco() as never,
      );
      checklist(1, 1);

      await servico.alternar(5, true, admin());

      expect(documentos.temDocumentoAceito).not.toHaveBeenCalled();
    });
  });
});

/**
 * A resolução da política é o ponto único da regra. `null` no processo NÃO é
 * "não": é "herda a trilha" — e confundir os dois faz um processo que ninguém
 * configurou parar de acompanhar a política do processo.
 */
describe('aprovacaoAutomaticaDoProcesso', () => {
  const comTrilha = (
    aprovacaoAutomatica: boolean | null,
    trilha: boolean,
  ) => ({
    aprovacaoAutomatica,
    modeloTrilha: { aprovacaoAutomatica: trilha },
  });

  it('null no processo HERDA a trilha, nos dois valores', () => {
    expect(aprovacaoAutomaticaDoProcesso(comTrilha(null, true))).toBe(true);
    expect(aprovacaoAutomaticaDoProcesso(comTrilha(null, false))).toBe(false);
  });

  it('o processo sobrepõe a trilha quando opinou', () => {
    expect(aprovacaoAutomaticaDoProcesso(comTrilha(false, true))).toBe(false);
    expect(aprovacaoAutomaticaDoProcesso(comTrilha(true, false))).toBe(true);
  });

  it('`false` no processo é decisão, não ausência', () => {
    // O caso que um `Boolean` com default `false` não conseguiria expressar:
    // aqui a trilha aprova sozinha e ESTE processo foi desligado à mão.
    expect(aprovacaoAutomaticaDoProcesso(comTrilha(false, true))).toBe(false);
  });
});
