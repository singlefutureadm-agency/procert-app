import { INestApplication } from '@nestjs/common';
import {
  Role,
  StatusCertificacao,
  StatusCertificado,
  TipoEtapa,
} from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { gerarHashSenha } from '../../src/common/utils/senha.util';
import { autenticar, prisma } from './aplicacao';

export const SENHA = 'Procert@2026';

/** Marco das etapas que o cenário já cria aprovadas. Fixo, para ser reproduzível. */
const APROVADA_EM = new Date('2026-03-01T12:00:00Z');

/**
 * Tabelas na ordem em que o TRUNCATE precisa acontecer.
 *
 * `CASCADE` resolveria sozinho, mas listar explicitamente documenta o grafo e
 * evita apagar por acidente algo que uma migration futura acrescentar sem que
 * ninguém repare.
 */
const TABELAS = [
  'notificacoes',
  'documentos_certificacao',
  'certificacoes_historico',
  'nao_conformidades',
  'certificados',
  'pagamentos',
  'micro_etapas_certificacao',
  'certificacoes_processo',
  'processos',
  'modelos_micro_etapa',
  'modelos_etapa',
  'funcionarios_areas',
  'areas',
  'modelos_trilha',
  'categorias_processo',
  'trilhas',
  'etapas_certificacao',
  'tokens_redefinicao_senha',
  'mensagens_contato',
  'configuracao_aparencia',
  'clientes',
  'funcionarios',
  'estados',
];

export interface Cenario {
  admin: string;
  funcionario: string;
  /** Id do ADMIN e do FUNCIONARIO, para os testes de notificação. */
  adminId: number;
  funcionarioId: number;
  /** Token do cliente DONO do processo/certificado/documento sob teste. */
  clienteDono: string;
  /** Token de um segundo cliente, sem nenhuma relação com eles. */
  clienteAlheio: string;

  clienteDonoId: number;
  clienteAlheioId: number;
  processoDonoId: number;
  processoAlheioId: number;

  certificadoId: number;
  documentoId: number;
  /** Etapa com `exigeDocumento`, usada nos testes de escrita. */
  certificacaoId: number;
  /**
   * Item de checklist que PEDE documento ao cliente, na etapa acima.
   *
   * O par dono/alheio existe para o caso que vaza sem erro nenhum: enviar
   * para a PRÓPRIA etapa informando a microetapa de OUTRO processo. Com um id
   * só, esse teste não é escrevível.
   */
  microEtapaDonoId: number;
  microEtapaAlheiaId: number;

  categoriaId: number;
  /** Trilha do catálogo à qual a categoria está vinculada. */
  trilhaId: number;
  /** Versão vigente dessa trilha — a que os processos do cenário carregam. */
  modeloTrilhaId: number;

  /** Nomes dos arquivos gravados EM DISCO, por pasta. */
  arquivos: {
    certificados: string;
    certificacoes: string;
    processos: string;
    aparencia: string;
  };
}

/**
 * Zera o banco e monta o cenário mínimo da matriz de autorização:
 * dois clientes, um processo de cada, e — no do primeiro — trilha aberta,
 * evidência anexada e certificado emitido.
 *
 * Os arquivos são gravados de verdade em `UPLOAD_DIR`. Isso é parte do teste:
 * um 404 em `/uploads/certificados/<uuid>.pdf` só prova negação se o arquivo
 * estiver lá. Sem isso o teste passaria por engano, provando apenas que o
 * arquivo não existe.
 */
export async function prepararCenario(app: INestApplication): Promise<Cenario> {
  const db = prisma(app);

  await db.$executeRawUnsafe(
    `TRUNCATE TABLE ${TABELAS.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );

  const senhaHash = await gerarHashSenha(SENHA);

  const estado = await db.estado.create({
    data: { sigla: 'SP', nome: 'São Paulo' },
  });

  const administradora = await db.funcionario.create({
    data: {
      nome: 'Ana Administradora',
      email: 'admin@procertocp.com.br',
      senhaHash,
      role: Role.ADMIN,
      estadoId: estado.id,
    },
  });

  const analista = await db.funcionario.create({
    data: {
      nome: 'Bruno Analista',
      email: 'analista@procertocp.com.br',
      senhaHash,
      role: Role.FUNCIONARIO,
      estadoId: estado.id,
    },
  });

  const dono = await db.cliente.create({
    data: {
      nome: 'Indústria Dona Ltda',
      email: 'dono@cliente.com.br',
      senhaHash,
      cnpj: '12.345.678/0001-99',
      estadoId: estado.id,
    },
  });

  const alheio = await db.cliente.create({
    data: {
      nome: 'Concorrente Alheia S.A.',
      email: 'alheio@cliente.com.br',
      senhaHash,
      cnpj: '98.765.432/0001-11',
      estadoId: estado.id,
    },
  });

  // A trilha é do catálogo e a categoria aponta para ela.
  const catalogo = await db.trilha.create({
    data: {
      nome: 'Trilha de material elétrico',
      versoes: {
        create: {
          versao: 1,
          ativo: true,
          etapas: {
            create: [
              {
                nome: 'Análise documental',
                ordem: 1,
                tipo: TipoEtapa.DOCUMENTAL,
                obrigatoria: true,
              },
              {
                nome: 'Ensaios laboratoriais',
                ordem: 2,
                tipo: TipoEtapa.ENSAIO,
                obrigatoria: true,
                exigeDocumento: true,
              },
              {
                nome: 'Selo verde',
                ordem: 3,
                tipo: TipoEtapa.OUTRO,
                obrigatoria: false,
              },
            ],
          },
        },
      },
    },
    include: { versoes: { include: { etapas: true } } },
  });

  const categoria = await db.categoriaProcesso.create({
    data: {
      nome: 'Material elétrico',
      normaReferencia: 'NBR 5361',
      validadeMeses: 12,
      trilhaId: catalogo.id,
    },
  });

  const trilha = catalogo.versoes[0];
  const etapas = [...trilha.etapas].sort((a, b) => a.ordem - b.ordem);

  const criarProcesso = async (
    clienteId: number,
    nome: string,
    responsavelId?: number,
  ) =>
    db.processo.create({
      data: {
        clienteId,
        categoriaId: categoria.id,
        modeloTrilhaId: trilha.id,
        responsavelId,
        nome,
        preco: 1000,
        certificacao: {
          // `APROVADO` exige `concluidaEm`: é a invariante
          // `ck_certificacao_concluida_em`, imposta pelo banco. O fixture
          // escreve direto no Prisma, sem passar pelo service que carimba os
          // marcos, então eles vêm à mão — e é bom que a constraint cobre
          // também o caminho de teste, senão a fixture provaria um estado que
          // produção recusa.
          create: etapas.map((etapa) => ({
            etapaId: etapa.id,
            ordem: etapa.ordem,
            status: StatusCertificacao.APROVADO,
            iniciadaEm: APROVADA_EM,
            concluidaEm: APROVADA_EM,
            // Só a etapa de ensaio ganha checklist, e nele um item que PEDE
            // documento ao cliente. `modeloMicroEtapaId` fica nulo: é rastro
            // da origem no catálogo, e o que se marca é esta cópia.
            ...(etapa.exigeDocumento && {
              microEtapas: {
                create: [
                  {
                    nome: 'Certificado de calibração do laboratório',
                    ordem: 1,
                    exigeDocumento: true,
                  },
                ],
              },
            }),
          })),
        },
      },
      include: {
        certificacao: {
          orderBy: { ordem: 'asc' },
          include: { microEtapas: true },
        },
      },
    });

  // O responsável é o ANALISTA, não a ADMIN: é o que permite provar que nem o
  // ADMIN recebe aviso de processo que não é dele.
  const processoDono = await criarProcesso(
    dono.id,
    'Disjuntor DIN 25A',
    analista.id,
  );
  const processoAlheio = await criarProcesso(alheio.id, 'Tomada 20A');

  const arquivos = gravarArquivos();

  // Evidência: pendura no histórico, não na etapa — é o que registra em que
  // ponto da trilha, e por quem, o arquivo entrou.
  const historico = await db.certificacaoHistorico.create({
    data: {
      certificacaoId: processoDono.certificacao[1].id,
      statusAnterior: StatusCertificacao.EM_ANDAMENTO,
      statusNovo: StatusCertificacao.APROVADO,
      observacao: 'Laudo de ensaio recebido',
      alteradoPorNome: 'Bruno Analista',
    },
  });

  const documento = await db.documentoCertificacao.create({
    data: {
      historicoId: historico.id,
      nomeArquivo: 'laudo-ensaio.pdf',
      arquivoUrl: `/uploads/certificacoes/${arquivos.certificacoes}`,
      tipoMime: 'application/pdf',
      tamanhoBytes: 1024,
      enviadoPorNome: 'Bruno Analista',
    },
  });

  const certificado = await db.certificado.create({
    data: {
      processoId: processoDono.id,
      numero: 'PROCERT-2026-000001',
      escopo: 'Disjuntores termomagnéticos até 25A',
      dataValidade: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      status: StatusCertificado.EMITIDO,
      emitidoPorNome: 'Ana Administradora',
      arquivoPdf: `/uploads/certificados/${arquivos.certificados}`,
    },
  });

  return {
    admin: await autenticar(app, 'admin@procertocp.com.br', SENHA),
    funcionario: await autenticar(app, 'analista@procertocp.com.br', SENHA),
    clienteDono: await autenticar(app, 'dono@cliente.com.br', SENHA),
    clienteAlheio: await autenticar(app, 'alheio@cliente.com.br', SENHA),

    adminId: administradora.id,
    funcionarioId: analista.id,

    clienteDonoId: dono.id,
    clienteAlheioId: alheio.id,
    processoDonoId: processoDono.id,
    processoAlheioId: processoAlheio.id,

    certificadoId: certificado.id,
    documentoId: documento.id,
    certificacaoId: processoDono.certificacao[1].id,
    microEtapaDonoId: processoDono.certificacao[1].microEtapas[0].id,
    microEtapaAlheiaId: processoAlheio.certificacao[1].microEtapas[0].id,

    categoriaId: categoria.id,
    trilhaId: catalogo.id,
    modeloTrilhaId: trilha.id,

    arquivos,
  };
}

/**
 * Grava um arquivo real em cada pasta de `UPLOAD_DIR`, pública e privada.
 *
 * Os nomes são fixos (e não UUID) de propósito: o teste precisa conseguir
 * montar a URL, e o UUID só serve para tornar o caminho difícil de adivinhar —
 * o que é obscuridade, não controle de acesso, e é exatamente o que estes
 * testes verificam não ser a única barreira.
 */
function gravarArquivos(): Cenario['arquivos'] {
  const raiz = join(process.cwd(), process.env.UPLOAD_DIR ?? './uploads');

  const gravar = (pasta: string, nome: string, conteudo: Buffer): string => {
    mkdirSync(join(raiz, pasta), { recursive: true });
    writeFileSync(join(raiz, pasta, nome), conteudo);
    return nome;
  };

  // PDF mínimo válido, para o Content-Type do download fazer sentido.
  const pdf = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  );
  // PNG 1×1 transparente.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  return {
    certificados: gravar('certificados', 'e2e-certificado.pdf', pdf),
    certificacoes: gravar('certificacoes', 'e2e-evidencia.pdf', pdf),
    processos: gravar('processos', 'e2e-foto-processo.png', png),
    aparencia: gravar('aparencia', 'e2e-logo.png', png),
  };
}

/** Caminho absoluto de um arquivo do cenário, para provar que ele existe. */
export function caminhoDoArquivo(pasta: string, nome: string): string {
  return join(process.cwd(), process.env.UPLOAD_DIR ?? './uploads', pasta, nome);
}
