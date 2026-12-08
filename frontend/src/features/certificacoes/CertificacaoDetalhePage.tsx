import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useAuth } from '@/auth/useAuth';
import { BadgeCertificacao } from '@/components/Badge';
import { CabecalhoPagina } from '@/components/CabecalhoPagina';
import { Carregando } from '@/components/Carregando';
import { EstadoVazio } from '@/components/EstadoVazio';
import { Icone, type NomeIcone } from '@/components/Icone';
import { Modal } from '@/components/Modal';
import { ModalConfirmacao } from '@/components/ModalConfirmacao';
import { Progresso } from '@/components/Progresso';
import { RegiaoRolavel } from '@/components/RegiaoRolavel';
import { mensagemDeErro, urlArquivo } from '@/lib/api';
import {
  formatarDataHora,
  rotuloStatusCertificacao,
  STATUS_CERTIFICACAO,
} from '@/lib/formatadores';
import { chaves } from '@/lib/queryClient';
import { PainelCertificadoProcesso } from '@/features/certificados/PainelCertificadoProcesso';
import { naoConformidadesApi } from '@/features/nao-conformidades/api';
import { CartaoNaoConformidade } from '@/features/nao-conformidades/CartaoNaoConformidade';
import type {
  AberturaNaoConformidade,
  CriticidadeNaoConformidade,
  EtapaTimeline,
  StatusCertificacao,
} from '@/types';
import { FOCO_MEU_ITEM, textoAvisados } from '@/features/notificacoes/rotulos';
import { certificacoesApi, type EtapaAlteracao } from './api';
import { DocumentosEtapa } from './DocumentosEtapa';
import { DocumentosSolicitados } from './DocumentosSolicitados';
import { ChecklistEtapa } from './ModalProcesso';

const CLASSE_ETAPA: Record<StatusCertificacao, string> = {
  PENDENTE: 'etapa--pendente',
  EM_ANDAMENTO: 'etapa--andamento',
  APROVADO: 'etapa--aprovado',
  REPROVADO: 'etapa--reprovado',
};

const ICONE_ETAPA: Record<StatusCertificacao, NomeIcone> = {
  PENDENTE: 'ampulheta',
  EM_ANDAMENTO: 'atualizar',
  APROVADO: 'check',
  REPROVADO: 'x',
};

type Rascunho = Record<number, { status: StatusCertificacao; observacao: string }>;

/** NCs digitadas mas ainda não enviadas, por linha de certificação. */
type RascunhoNc = Record<number, AberturaNaoConformidade | undefined>;

/**
 * Campos da NC exibidos quando a etapa é marcada como reprovada.
 * Fica embutido no card da etapa porque a NC é enviada junto do lote — não há
 * "salvar NC" separado enquanto a reprovação não foi confirmada.
 */
function FormularioNaoConformidade({
  valor,
  aoMudar,
}: {
  valor?: AberturaNaoConformidade;
  aoMudar: (dados: AberturaNaoConformidade | undefined) => void;
}) {
  const atual: AberturaNaoConformidade = valor ?? {
    descricao: '',
    criticidade: 'MENOR',
  };

  return (
    <div className="nc-formulario">
      <span className="texto-pequeno texto-fraco">
        Registrar não conformidade (opcional)
      </span>

      <textarea
        rows={3}
        value={atual.descricao}
        placeholder="O que foi encontrado de não conforme"
        onChange={(evento) => {
          const descricao = evento.target.value;
          // Campo esvaziado significa "não abrir NC".
          aoMudar(descricao.trim() ? { ...atual, descricao } : undefined);
        }}
      />

      <div className="nc-formulario__linha">
        <select
          value={atual.criticidade}
          aria-label="Criticidade"
          onChange={(evento) =>
            aoMudar({
              ...atual,
              criticidade: evento.target.value as CriticidadeNaoConformidade,
            })
          }
        >
          <option value="MENOR">Menor</option>
          <option value="MAIOR">Maior</option>
        </select>

        <input
          type="date"
          aria-label="Prazo de resposta"
          value={atual.prazoResposta ?? ''}
          onChange={(evento) =>
            aoMudar({ ...atual, prazoResposta: evento.target.value || undefined })
          }
        />
      </div>
    </div>
  );
}

/** NCs da etapa que ainda esperam avaliação da equipe. */
function pendentesDe(etapa: EtapaTimeline) {
  return etapa.naoConformidades.filter(
    (nc) => nc.status === 'ABERTA' || nc.status === 'EM_TRATATIVA',
  );
}

/**
 * Chamada para as não conformidades da etapa.
 *
 * Elas ficavam abertas dentro do card: descrição, resposta do cliente, parecer
 * e os botões de avaliar, tudo empilhado numa coluna de 268px. O que a etapa
 * precisa dizer na trilha é que há pendência e quantas — o resto é leitura, e
 * leitura pede largura, que é o que o modal dá.
 */
function AvisoNaoConformidades({
  etapa,
  aoAbrir,
}: {
  etapa: EtapaTimeline;
  aoAbrir: () => void;
}) {
  const total = etapa.naoConformidades.length;
  const pendentes = pendentesDe(etapa).length;
  const rotulo = total === 1 ? 'não conformidade' : 'não conformidades';

  return (
    <button
      type="button"
      className={`aviso-nc ${pendentes > 0 ? 'aviso-nc--pendente' : ''}`}
      onClick={aoAbrir}
      /*
       * O número sozinho não diz o que ele conta, e o ícone não diz se ainda há
       * o que fazer. O rótulo acessível junta as duas coisas numa frase — não é
       * a soma dos textos soltos que o leitor de tela encontraria.
       */
      aria-label={`${total} ${rotulo} nesta etapa, ${
        pendentes > 0 ? `${pendentes} aguardando avaliação` : 'todas encerradas'
      }. Abrir detalhes.`}
    >
      <span className="aviso-nc__marca">
        <Icone nome="alerta" tamanho={18} />
        <span className="aviso-nc__contagem" aria-hidden>
          {total}
        </span>
      </span>

      <span aria-hidden>
        <strong>{rotulo === 'não conformidade' ? 'Não conformidade' : 'Não conformidades'}</strong>
        <span className="aviso-nc__estado">
          {pendentes > 0 ? `${pendentes} aguardando avaliação` : 'todas encerradas'}
        </span>
      </span>
    </button>
  );
}

function montarRascunho(etapas: EtapaTimeline[]): Rascunho {
  return Object.fromEntries(
    etapas.map((etapa) => [
      etapa.id,
      { status: etapa.status, observacao: etapa.observacao ?? '' },
    ]),
  );
}

export function CertificacaoDetalhePage() {
  const { processoId } = useParams();
  const id = Number(processoId);
  const [busca, setBusca] = useSearchParams();

  const { temPapel } = useAuth();
  const podeEditar = temPapel('ADMIN', 'FUNCIONARIO');
  const queryClient = useQueryClient();

  const [rascunho, setRascunho] = useState<Rascunho>({});
  const [ncsNovas, setNcsNovas] = useState<RascunhoNc>({});
  const [confirmarMigracao, setConfirmarMigracao] = useState(false);
  /** Id da etapa cujas não conformidades estão abertas no modal. */
  const [ncsDaEtapa, setNcsDaEtapa] = useState<number | null>(null);

  /*
   * Guarda QUAL formato está sendo gerado, não um booleano: os dois botões
   * ficam desabilitados durante a geração (o XLSX de uma trilha longa leva um
   * instante), mas só o que foi clicado troca o rótulo para "Gerando...".
   */
  const [exportando, setExportando] = useState<'xlsx' | 'csv' | null>(null);

  async function exportar(formato: 'xlsx' | 'csv') {
    setExportando(formato);
    try {
      await certificacoesApi.exportar(id, formato);
    } catch (erro) {
      toast.error(mensagemDeErro(erro, 'Não foi possível gerar a planilha.'));
    } finally {
      setExportando(null);
    }
  }

  const { data, isLoading, isError } = useQuery({
    queryKey: chaves.certificacao(id),
    queryFn: () => certificacoesApi.porProcesso(id),
    enabled: Number.isFinite(id),
  });

  useEffect(() => {
    if (data) setRascunho(montarRascunho(data.etapas));
  }, [data]);

  // Veio do "sua vez" do sino: rola até o 1º item aberto de quem está logado
  // e põe o foco na caixa dele. Uma vez só — o parâmetro sai da URL, senão
  // cada recarga da certificação puxaria a tela de volta.
  const focarMeuItem = busca.toString() === FOCO_MEU_ITEM;
  useEffect(() => {
    if (!data || !focarMeuItem) return;
    const quadro = requestAnimationFrame(() => {
      const item = document.querySelector<HTMLElement>('[data-meu-item]');
      if (item) {
        item.scrollIntoView({ block: 'center' });
        item.classList.add('processo__item--foco');
        item
          .querySelector<HTMLInputElement>('input[type="checkbox"]')
          ?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
      }
      setBusca({}, { replace: true });
    });
    return () => cancelAnimationFrame(quadro);
  }, [data, focarMeuItem, setBusca]);

  const salvar = useMutation({
    mutationFn: (alteracoes: EtapaAlteracao[]) =>
      certificacoesApi.salvar(id, alteracoes),
    onSuccess: (atualizado) => {
      queryClient.setQueryData(chaves.certificacao(id), atualizado);
      void queryClient.invalidateQueries({ queryKey: ['certificacoes'] });
      void queryClient.invalidateQueries({ queryKey: ['processos'] });
      void queryClient.invalidateQueries({ queryKey: ['nao-conformidades'] });
      void queryClient.invalidateQueries({ queryKey: chaves.dashboard });
      setNcsNovas({});
      toast.success('Certificação atualizada e histórico registrado.');
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  const avaliarNc = useMutation({
    mutationFn: ({
      id: ncId,
      status,
    }: {
      id: number;
      status: 'RESOLVIDA' | 'REPROVADA';
    }) => naoConformidadesApi.avaliar(ncId, status),
    onSuccess: (_, variaveis) => {
      toast.success(
        variaveis.status === 'RESOLVIDA'
          ? 'Não conformidade resolvida — etapa reaberta para reavaliação.'
          : 'Não conformidade encerrada como reprovada.',
      );
      void queryClient.invalidateQueries({ queryKey: ['certificacoes'] });
      void queryClient.invalidateQueries({ queryKey: ['nao-conformidades'] });
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  /** Mesma rota do quadro: fechar o checklist pode aprovar a etapa. */
  const marcarMicro = useMutation({
    mutationFn: ({ id: microId, concluida }: { id: number; concluida: boolean }) =>
      certificacoesApi.alternarMicroEtapa(microId, concluida),
    onSuccess: (resultado) => {
      if (resultado.etapaAprovada) {
        toast.success('Checklist concluído: a etapa foi aprovada.');
      } else if (resultado.aviso) {
        toast.warning(resultado.aviso, { duration: 8000 });
      }
      const avisados = textoAvisados(resultado.avisados);
      if (avisados) toast.info(avisados);
      void queryClient.invalidateQueries({ queryKey: ['certificacoes'] });
      if (resultado.etapaAprovada) {
        void queryClient.invalidateQueries({ queryKey: ['processos'] });
        void queryClient.invalidateQueries({ queryKey: chaves.dashboard });
      }
    },
    onError: (erro) =>
      toast.error(mensagemDeErro(erro, 'Não foi possível marcar a microetapa.')),
  });

  // Consulta silenciosa: se a categoria publicou uma versão nova da trilha
  // depois da submissão, o aviso aparece — mas migrar exige confirmação.
  // Resolvida do `data`, nunca copiada: ver o comentário no modal lá embaixo.
  const etapaDasNcs = data?.etapas.find((e) => e.id === ncsDaEtapa) ?? null;

  const { data: versao } = useQuery({
    queryKey: chaves.versaoTrilha(id),
    queryFn: () => certificacoesApi.verificarVersao(id),
    enabled: podeEditar,
  });

  const migrarVersao = useMutation({
    mutationFn: () => certificacoesApi.migrarVersao(id),
    onSuccess: (resultado) => {
      toast.success(resultado.mensagem);
      setConfirmarMigracao(false);
      void queryClient.invalidateQueries({ queryKey: ['certificacoes'] });
      void queryClient.invalidateQueries({ queryKey: ['processos'] });
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  /** Progresso recalculado ao vivo, antes mesmo de salvar. */
  const progressoLocal = useMemo(() => {
    const valores = Object.values(rascunho);
    if (valores.length === 0) return 0;

    const aprovadas = valores.filter((item) => item.status === 'APROVADO').length;
    return Math.round((aprovadas / valores.length) * 100);
  }, [rascunho]);

  const alteracoes = useMemo(() => {
    if (!data) return [];

    return data.etapas
      .filter((etapa) => {
        const atual = rascunho[etapa.id];
        if (!atual) return false;
        return (
          atual.status !== etapa.status ||
          atual.observacao !== (etapa.observacao ?? '')
        );
      })
      .map<EtapaAlteracao>((etapa) => ({
        id: etapa.id,
        status: rascunho[etapa.id].status,
        observacao: rascunho[etapa.id].observacao || undefined,
        // A NC só acompanha a etapa quando ela de fato vai como reprovada.
        naoConformidade:
          rascunho[etapa.id].status === 'REPROVADO' && ncsNovas[etapa.id]?.descricao
            ? ncsNovas[etapa.id]
            : undefined,
      }));
  }, [data, rascunho, ncsNovas]);

  if (isLoading) return <Carregando mensagem="Carregando certificação..." />;

  if (isError || !data) {
    return (
      <EstadoVazio
        icone="alerta"
        titulo="Certificação não encontrada"
        descricao="O processo pode ter sido removido ou você não tem acesso a ele."
        acao={
          <Link to="/certificacoes" className="btn btn--primario">
            Voltar ao acompanhamento
          </Link>
        }
      />
    );
  }

  return (
    <>
      <CabecalhoPagina
        titulo={data.processo.nome}
        descricao={`Cliente: ${data.cliente.nome} · ${data.resumo.etapasAprovadas} de ${data.resumo.totalEtapas} etapas aprovadas`}
        acoes={
          <>
            <Link to="/certificacoes" className="btn">
              <Icone nome="seta-esquerda" tamanho={16} />
              Voltar
            </Link>

            <button
              type="button"
              className="btn"
              onClick={() => exportar('xlsx')}
              disabled={exportando !== null}
            >
              <Icone nome="download" tamanho={16} />
              {exportando === 'xlsx' ? 'Gerando...' : 'Excel'}
            </button>

            <button
              type="button"
              className="btn"
              onClick={() => exportar('csv')}
              disabled={exportando !== null}
            >
              <Icone nome="download" tamanho={16} />
              {exportando === 'csv' ? 'Gerando...' : 'CSV'}
            </button>
            {podeEditar && versao && !versao.atualizado && (
              <button
                type="button"
                className="btn"
                onClick={() => setConfirmarMigracao(true)}
                title={versao.mensagem}
              >
                <Icone nome="atualizar" tamanho={16} />
                {/* Trocada a trilha da categoria, os dois lados podem ser "v1":
                    o número sozinho vira "v1 → v1" e não informa nada. */}
                {versao.trilhaProcesso === versao.trilhaVigente
                  ? `Atualizar trilha (v${versao.versaoProcesso} → v${versao.versaoVigente})`
                  : `Migrar para "${versao.trilhaVigente}" (v${versao.versaoVigente})`}
              </button>
            )}
          </>
        }
      />

      {/*
        Processo sem responsável não avisa NINGUÉM sobre documento — nem o
        ADMIN. É consequência assumida da regra, mas ficava invisível: a equipe
        aceitava um envio e ninguém entendia por que aviso nenhum apareceu.
        Uma linha, só para a equipe, no lugar onde a ação acontece.
      */}
      {podeEditar && data.processo.responsavel === null && (
        <p className="aviso-sem-responsavel texto-pequeno">
          <Icone nome="sino" tamanho={15} />
          <span>
            Este processo não tem responsável, então <strong>nenhum aviso de
            documento é enviado</strong>. Defina um em{' '}
            <Link to={`/processos/${data.processo.id}/editar`}>
              editar o processo
            </Link>
            .
          </span>
        </p>
      )}

      <section className="card vidro">
        <div className="entre">
          <div className="linha-flex">
            {data.processo.fotoUrl && (
              <img
                className="avatar"
                style={{ width: 64, height: 64 }}
                src={urlArquivo(data.processo.fotoUrl)}
                alt=""
              />
            )}
            <div>
              <strong>{data.processo.nome}</strong>
              <p className="texto-pequeno texto-suave" style={{ margin: '4px 0 0' }}>
                {data.processo.descricao ?? 'Sem descrição técnica cadastrada.'}
              </p>
            </div>
          </div>

          <div style={{ minWidth: 220 }}>
            <Progresso valor={podeEditar ? progressoLocal : data.resumo.progresso} />
            <p className="texto-pequeno texto-fraco" style={{ margin: '6px 0 0' }}>
              {data.resumo.concluida ? (
                <>
                  <Icone nome="verificado" tamanho={14} className="icone icone--em-linha" />
                  Certificação concluída
                </>
              ) : (
                'Certificação em andamento'
              )}
            </p>
          </div>
        </div>
      </section>

      <section className="vidro timeline">
        <RegiaoRolavel rotulo="Trilha de etapas da certificação" className="timeline__pista">
          <ol className="timeline__lista">
            {data.etapas.map((etapa, indice) => {
              const atual = rascunho[etapa.id] ?? {
                status: etapa.status,
                observacao: etapa.observacao ?? '',
              };

              /*
               * O trecho de linha entre dois marcadores só é "vencido" quando a
               * etapa à esquerda dele está aprovada. Cada segmento responde pelo
               * par que liga, e não por uma porcentagem — era a barra única que
               * mentia: `width: calc(progresso% - 24px)` media a largura do
               * contêiner, não a distância entre o primeiro e o último marcador,
               * então com a trilha rolando 100% parava bem antes do fim.
               */
              const anterior = data.etapas[indice - 1];
              const statusAnterior = anterior
                ? (rascunho[anterior.id]?.status ?? anterior.status)
                : undefined;

              return (
                <li
                  key={etapa.id}
                  className={`timeline__item ${CLASSE_ETAPA[atual.status]}`}
                >
                  <span className="apenas-leitor-tela">
                    Etapa {indice + 1} de {data.etapas.length}
                  </span>

                  {/* O eixo mora fora do card de propósito: é ele que atravessa
                      o vão entre as colunas, e a linha precisa encostar no
                      marcador vizinho, não parar na borda do cartão. */}
                  <div
                    className={`timeline__eixo ${
                      statusAnterior === 'APROVADO' ? 'timeline__eixo--antes-vencido' : ''
                    } ${atual.status === 'APROVADO' ? 'timeline__eixo--depois-vencido' : ''}`}
                    aria-hidden
                  >
                    <span className="timeline__marcador">
                      <Icone nome={ICONE_ETAPA[atual.status]} tamanho={18} />
                    </span>
                  </div>

                  <article className={`etapa vidro ${CLASSE_ETAPA[atual.status]}`}>
                    <div className="etapa__titulo">
                      <span className="etapa__ordem">{etapa.ordem}</span>
                      {etapa.etapa.nome}
                    </div>

                    {podeEditar ? (
                      <>
                        <div className="campo">
                          <label htmlFor={`status-${etapa.id}`}>Status</label>
                          <select
                            id={`status-${etapa.id}`}
                            value={atual.status}
                            onChange={(evento) =>
                              setRascunho((anterior) => ({
                                ...anterior,
                                [etapa.id]: {
                                  ...atual,
                                  status: evento.target.value as StatusCertificacao,
                                },
                              }))
                            }
                          >
                            {STATUS_CERTIFICACAO.map((status) => (
                              <option key={status} value={status}>
                                {rotuloStatusCertificacao[status]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="campo">
                          <label htmlFor={`obs-${etapa.id}`}>Observação</label>
                          <textarea
                            id={`obs-${etapa.id}`}
                            rows={3}
                            value={atual.observacao}
                            placeholder="Registre o parecer técnico desta etapa"
                            onChange={(evento) =>
                              setRascunho((anterior) => ({
                                ...anterior,
                                [etapa.id]: { ...atual, observacao: evento.target.value },
                              }))
                            }
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ textAlign: 'center' }}>
                          <BadgeCertificacao status={etapa.status} />
                        </div>
                        <p className="texto-pequeno texto-suave">
                          {etapa.observacao ?? 'Sem observações.'}
                        </p>
                      </>
                    )}

                    {podeEditar && etapa.microEtapas.length > 0 && (
                      <div className="etapa__micro">
                        <span className="texto-pequeno texto-fraco">Checklist</span>
                        {/* Marcar recarrega a certificação, e a recarga refaz o
                            rascunho: status digitado e não salvo se perderia. */}
                        <ChecklistEtapa
                          etapa={etapa}
                          salvando={marcarMicro.isPending}
                          bloqueado={alteracoes.length > 0}
                          aoAlternar={(microId, concluida) =>
                            marcarMicro.mutate({ id: microId, concluida })
                          }
                        />
                        {alteracoes.length > 0 && (
                          <p className="texto-pequeno texto-fraco">
                            Salve ou descarte as alterações para marcar o checklist.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Documentos PEDIDOS ao cliente. Sem `podeEditar`: esta
                        tela é a timeline do processo e o cliente a alcança, e é
                        ele quem envia. O que ele NÃO pode é julgar o envio —
                        daí `podeAvaliar`. */}
                    <DocumentosSolicitados
                      processoId={id}
                      etapa={etapa}
                      podeAvaliar={podeEditar}
                    />

                    {/* Evidência da ETAPA, anexada pela equipe. Outro tipo de
                        documento: não passa por aceite. */}
                    <DocumentosEtapa
                      processoId={id}
                      etapa={etapa}
                      podeAnexar={podeEditar}
                    />

                    {/* NC pendente de abertura: o formulário viaja no mesmo lote
                        do salvamento, então a reprovação e a NC nascem juntas. */}
                    {podeEditar &&
                      atual.status === 'REPROVADO' &&
                      etapa.status !== 'REPROVADO' && (
                        <FormularioNaoConformidade
                          valor={ncsNovas[etapa.id]}
                          aoMudar={(dados) =>
                            setNcsNovas((anterior) => ({ ...anterior, [etapa.id]: dados }))
                          }
                        />
                      )}

                    {etapa.naoConformidades.length > 0 && (
                      <AvisoNaoConformidades
                        etapa={etapa}
                        aoAbrir={() => setNcsDaEtapa(etapa.id)}
                      />
                    )}

                    <p className="texto-pequeno texto-fraco etapa__rodape">
                      Atualizado em {formatarDataHora(etapa.atualizadoEm)}
                    </p>
                  </article>
                </li>
              );
            })}
          </ol>
        </RegiaoRolavel>

        {podeEditar && (
          <div className="form-acoes" style={{ padding: '8px 12px 12px' }}>
            <span className="texto-pequeno texto-fraco" style={{ marginRight: 'auto' }}>
              {alteracoes.length === 0
                ? 'Nenhuma alteração pendente.'
                : `${alteracoes.length} etapa(s) alterada(s).`}
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => data && setRascunho(montarRascunho(data.etapas))}
              disabled={alteracoes.length === 0 || salvar.isPending}
            >
              Descartar
            </button>
            <button
              type="button"
              className="btn btn--primario"
              onClick={() => salvar.mutate(alteracoes)}
              disabled={alteracoes.length === 0 || salvar.isPending}
            >
              {salvar.isPending ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </div>
        )}
      </section>

      <PainelCertificadoProcesso
        processoId={id}
        processoNome={data.processo.nome}
        obrigatoriasAprovadas={data.resumo.obrigatoriasAprovadas}
      />

      <section className="card vidro">
        <h2 style={{ fontSize: '1.05rem' }}>Histórico de alterações</h2>
        <p className="texto-pequeno texto-fraco">
          Registro imutável de cada mudança de status, com autoria e data.
        </p>

        {data.etapas.every((etapa) => etapa.historico.length === 0) ? (
          <EstadoVazio
            icone="relogio"
            titulo="Nenhuma alteração registrada"
            descricao="O histórico começa a ser preenchido na primeira mudança de status."
          />
        ) : (
          <div style={{ display: 'grid', gap: 18, marginTop: 14 }}>
            {data.etapas
              .filter((etapa) => etapa.historico.length > 0)
              .map((etapa) => (
                <div key={etapa.id}>
                  <h3 style={{ fontSize: '0.95rem' }}>
                    {etapa.ordem}. {etapa.etapa.nome}
                  </h3>
                  <ul className="historico">
                    {etapa.historico.map((registro) => (
                      <li key={registro.id}>
                        {/* Anexo não é transição: o registro nasce com o
                            status inalterado só para datar e assinar o envio. */}
                        {registro.statusAnterior === registro.statusNovo ? (
                          <strong className="linha-flex">
                            <Icone nome="clipe" tamanho={14} />
                            Documento anexado
                          </strong>
                        ) : (
                          <>
                            <strong>
                              {registro.statusAnterior
                                ? rotuloStatusCertificacao[registro.statusAnterior]
                                : '—'}
                            </strong>{' '}
                            →{' '}
                            <strong>
                              {rotuloStatusCertificacao[registro.statusNovo]}
                            </strong>
                          </>
                        )}
                        {registro.observacao && (
                          <p className="texto-suave" style={{ margin: '6px 0 0' }}>
                            {registro.observacao}
                          </p>
                        )}
                        <time>
                          {registro.alteradoPorNome} ·{' '}
                          {formatarDataHora(registro.alteradoEm)}
                        </time>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </section>

      <ModalConfirmacao
        aberto={confirmarMigracao}
        titulo="Atualizar a trilha deste processo"
        mensagem={
          `${versao?.mensagem ?? ''} ` +
          'As etapas já avaliadas e o histórico são preservados; nada é reavaliado.'
        }
        rotuloConfirmar="Atualizar trilha"
        carregando={migrarVersao.isPending}
        aoCancelar={() => setConfirmarMigracao(false)}
        aoConfirmar={() => migrarVersao.mutate()}
      />

      {/* Lido do `data` a cada render, não copiado para o estado: avaliar uma NC
          invalida a consulta, e o modal precisa mostrar o status novo sem
          fechar. Guardar a etapa no `useState` deixaria a tela congelada no que
          era verdade quando o modal abriu. */}
      {etapaDasNcs && (
        <Modal
          aberto
          largura="ampla"
          comBotaoFechar
          titulo={`Não conformidades · ${etapaDasNcs.etapa.nome}`}
          aoFechar={() => setNcsDaEtapa(null)}
        >
          <div className="nc-lista">
            {etapaDasNcs.naoConformidades.map((nc) => (
              <CartaoNaoConformidade
                key={nc.id}
                nc={nc}
                acoes={
                  podeEditar &&
                  (nc.status === 'ABERTA' || nc.status === 'EM_TRATATIVA') ? (
                    <>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          avaliarNc.mutate({ id: nc.id, status: 'RESOLVIDA' })
                        }
                        disabled={avaliarNc.isPending}
                        title="Reabre a etapa como Em andamento para reavaliação"
                      >
                        <Icone nome="check" tamanho={16} />
                        Resolver
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          avaliarNc.mutate({ id: nc.id, status: 'REPROVADA' })
                        }
                        disabled={avaliarNc.isPending}
                        title="Encerra a NC mantendo a etapa reprovada"
                      >
                        <Icone nome="x" tamanho={16} />
                        Reprovar
                      </button>
                    </>
                  ) : undefined
                }
              />
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
