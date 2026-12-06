import { Prisma, StatusCertificacao, TipoNotificacao } from '@prisma/client';

import { UsuarioAutenticado } from '../../common/decorators/current-user.decorator';
import { AvisoAEnviar, avisosPara } from '../notificacoes/notificacoes.service';

/**
 * De onde parte a busca do próximo item: o item recém-concluído, ou a etapa
 * recém-aprovada (`itemNome` e `itemOrdem` nulos — aprovação na linha do tempo).
 */
export interface OrigemDoAviso {
  itemNome: string | null;
  itemOrdem: number | null;
  certificacaoId: number;
  certificacaoOrdem: number;
  etapaNome: string;
  processoId: number;
}

/**
 * Texto do aviso "sua vez". Composto na gravação, como todo aviso: renomear o
 * item depois não reescreve o que a pessoa já recebeu. O prazo vira data
 * absoluta a partir de agora — é o momento em que o item passou a ser dela.
 */
export function textoMicroEtapaLiberada(
  origem: Pick<OrigemDoAviso, 'itemNome' | 'etapaNome'>,
  proxima: {
    nome: string;
    etapaNome: string;
    processoNome: string;
    prazoSlaHoras: number | null;
  },
  autorNome: string,
  agora: Date = new Date(),
): { titulo: string; detalhe: string } {
  const outraEtapa = proxima.etapaNome !== origem.etapaNome;
  const prazo =
    proxima.prazoSlaHoras === null
      ? 'Sem prazo definido para este item.'
      : `Prazo: ${proxima.prazoSlaHoras} h, até ${new Date(
          agora.getTime() + proxima.prazoSlaHoras * 3_600_000,
        ).toLocaleString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          dateStyle: 'short',
          timeStyle: 'short',
        })}.`;
  const feito =
    origem.itemNome === null
      ? `${autorNome} aprovou a etapa ${origem.etapaNome}.`
      : `${autorNome} concluiu "${origem.itemNome}" (${origem.etapaNome}).`;

  return {
    titulo: `Sua vez: "${proxima.nome}" em "${proxima.processoNome}"`,
    detalhe:
      `${feito} O próximo item${outraEtapa ? `, na etapa ${proxima.etapaNome},` : ''} ` +
      `é seu. ${prazo}`,
  };
}

/**
 * O aviso para o responsável pelo próximo item em aberto — a gravar pelo
 * chamador, no mesmo `tx` do evento.
 *
 * - `etapa`: o próximo item ainda não concluído do MESMO checklist, pela
 *   ordem. Itens anteriores em aberto não contam: o checklist não é
 *   sequencial, e o que a pessoa acabou de fazer libera o que vem depois.
 * - `seguintes`: só quando a etapa foi APROVADA (pelo checklist ou na linha do
 *   tempo) — é aí que o trabalho muda de etapa. Pega a próxima etapa não
 *   aprovada e o primeiro item aberto dela; etapa seguinte sem checklist não
 *   avisa ninguém, e não se pula para a outra: o próximo passo real é ela.
 *
 * O destinatário é o responsável DO ITEM. Item sem responsável não avisa, e
 * quem é dono do próximo não recebe o eco (`avisosPara`). Aviso idêntico ainda
 * não lido não se repete: desmarcar e marcar de novo não enche a caixa.
 */
export async function avisosDaProxima(
  tx: Prisma.TransactionClient,
  origem: OrigemDoAviso,
  escopo: 'etapa' | 'seguintes',
  usuario: UsuarioAutenticado,
): Promise<{ avisos: AvisoAEnviar[]; destinatarioNome: string | null }> {
  const nenhum = { avisos: [], destinatarioNome: null };
  const selectItem = {
    nome: true,
    responsavelId: true,
    responsavel: { select: { nome: true } },
    prazoSlaHoras: true,
    certificacao: {
      select: {
        etapa: { select: { nome: true } },
        processo: { select: { nome: true } },
      },
    },
  } satisfies Prisma.MicroEtapaCertificacaoSelect;

  let proxima;
  if (escopo === 'etapa') {
    proxima = await tx.microEtapaCertificacao.findFirst({
      where: {
        certificacaoId: origem.certificacaoId,
        ordem: { gt: origem.itemOrdem ?? 0 },
        concluida: false,
      },
      orderBy: { ordem: 'asc' },
      select: selectItem,
    });
  } else {
    const etapa = await tx.certificacaoProcesso.findFirst({
      where: {
        processoId: origem.processoId,
        ordem: { gt: origem.certificacaoOrdem },
        status: { not: StatusCertificacao.APROVADO },
      },
      orderBy: { ordem: 'asc' },
      select: { id: true },
    });
    proxima =
      etapa &&
      (await tx.microEtapaCertificacao.findFirst({
        where: { certificacaoId: etapa.id, concluida: false },
        orderBy: { ordem: 'asc' },
        select: selectItem,
      }));
  }
  if (!proxima) return nenhum;

  const avisos = avisosPara(proxima.responsavelId, usuario.id, {
    tipo: TipoNotificacao.MICROETAPA_LIBERADA,
    processoId: origem.processoId,
    ...textoMicroEtapaLiberada(
      origem,
      {
        nome: proxima.nome,
        etapaNome: proxima.certificacao.etapa.nome,
        processoNome: proxima.certificacao.processo.nome,
        prazoSlaHoras: proxima.prazoSlaHoras,
      },
      usuario.nome,
    ),
  });
  if (avisos.length === 0) return nenhum;

  const [aviso] = avisos;
  const repetido = await tx.notificacao.findFirst({
    where: {
      destinatarioId: aviso.destinatarioId,
      tipo: aviso.tipo,
      processoId: aviso.processoId,
      titulo: aviso.titulo,
      lidaEm: null,
    },
    select: { id: true },
  });
  // O nome volta para a tela dizer a quem o aviso foi — mesmo quando ele já
  // estava na caixa e não foi regravado: a pessoa continua avisada.
  return {
    avisos: repetido ? [] : avisos,
    destinatarioNome: proxima.responsavel?.nome ?? null,
  };
}
