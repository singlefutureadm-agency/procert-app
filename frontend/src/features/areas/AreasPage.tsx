import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { BadgeStatus } from '@/components/Badge';
import { CabecalhoPagina } from '@/components/CabecalhoPagina';
import { Campo } from '@/components/Campo';
import { EsqueletoTabela } from '@/components/Esqueleto';
import { EstadoVazio } from '@/components/EstadoVazio';
import { Icone } from '@/components/Icone';
import { Modal } from '@/components/Modal';
import { ModalConfirmacao } from '@/components/ModalConfirmacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { mensagemDeErro } from '@/lib/api';
import { chaves } from '@/lib/queryClient';
import type { Area } from '@/types';
import { areasApi } from './api';

/**
 * Catálogo de áreas de trabalho (ADMIN). Substituiu o enum fixo de "papel
 * funcional": as etapas da trilha apontam para uma área, e cada pessoa da
 * equipe pertence a uma ou mais.
 */
export function AreasPage() {
  const queryClient = useQueryClient();
  /** `null` = fechado; `{}` = criando; com `area` = renomeando. */
  const [edicao, setEdicao] = useState<{ area?: Area } | null>(null);
  const [nome, setNome] = useState('');
  const [excluir, setExcluir] = useState<Area | null>(null);

  const { data: areas, isLoading } = useQuery({
    queryKey: chaves.areas(false),
    queryFn: () => areasApi.listar(false),
  });

  // Prefixo: a lista completa e a de ativas (seletoras) mudam juntas. Quadro,
  // checklist e trilhas trazem o NOME da área embutido e precisam refazer.
  const recarregar = () => {
    for (const prefixo of ['areas', 'certificacoes', 'trilhas']) {
      void queryClient.invalidateQueries({ queryKey: [prefixo] });
    }
  };

  const salvar = useMutation({
    mutationFn: () =>
      edicao?.area ? areasApi.atualizar(edicao.area.id, { nome }) : areasApi.criar(nome),
    onSuccess: () => {
      toast.success('Área salva.');
      recarregar();
      setEdicao(null);
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  const alternar = useMutation({
    mutationFn: (area: Area) =>
      areasApi.atualizar(area.id, { status: area.status === 'ATIVO' ? 'INATIVO' : 'ATIVO' }),
    onSuccess: () => {
      toast.success('Status atualizado.');
      recarregar();
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  const remover = useMutation({
    mutationFn: (area: Area) => areasApi.remover(area.id),
    onSuccess: () => {
      toast.success('Área excluída.');
      recarregar();
      setExcluir(null);
    },
    onError: (erro) => {
      toast.error(mensagemDeErro(erro));
      setExcluir(null);
    },
  });

  function abrir(area?: Area) {
    setNome(area?.nome ?? '');
    setEdicao({ area });
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (nome.trim()) salvar.mutate();
  }

  return (
    <>
      <CabecalhoPagina
        titulo="Áreas de trabalho"
        descricao="De quem é cada etapa no fluxo. A pessoa entra na área pelo cadastro dela, em Equipe interna."
        acoes={
          <button type="button" className="btn btn--primario" onClick={() => abrir()}>
            + Nova área
          </button>
        }
      />

      <section className="vidro">
        {isLoading ? (
          <EsqueletoTabela />
        ) : !areas?.length ? (
          <EstadoVazio icone="pessoas" titulo="Nenhuma área cadastrada" />
        ) : (
          <TabelaRolavel rotulo="Áreas de trabalho">
            <table className="tabela" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader">Nome</th>
                  <th role="columnheader">Pessoas</th>
                  <th role="columnheader">Status</th>
                  <th role="columnheader" className="texto-direita">Ações</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {areas.map((area) => (
                  <tr role="row" key={area.id}>
                    <td role="cell" data-principal style={{ fontWeight: 600 }}>
                      {area.nome}
                      {area.cliente && (
                        <span className="texto-suave texto-pequeno"> · etapas do cliente</span>
                      )}
                    </td>
                    <td role="cell" data-rotulo="Pessoas" className="texto-suave">
                      {area.cliente ? '—' : area._count.funcionarios}
                    </td>
                    <td role="cell" data-rotulo="Status">
                      <BadgeStatus status={area.status} />
                    </td>
                    <td role="cell" className="tabela__celula-acoes">
                      <div className="tabela__acoes">
                        <button
                          type="button"
                          className="btn btn--icone"
                          title="Renomear"
                          aria-label={`Renomear ${area.nome}`}
                          onClick={() => abrir(area)}
                        >
                          <Icone nome="lapis" />
                        </button>
                        {!area.cliente && (
                          <>
                            <button
                              type="button"
                              className="btn btn--icone"
                              title={area.status === 'ATIVO' ? 'Desativar' : 'Reativar'}
                              aria-label={`${area.status === 'ATIVO' ? 'Desativar' : 'Reativar'} ${area.nome}`}
                              disabled={alternar.isPending}
                              onClick={() => alternar.mutate(area)}
                            >
                              <Icone nome={area.status === 'ATIVO' ? 'proibido' : 'reciclar'} />
                            </button>
                            <button
                              type="button"
                              className="btn btn--icone"
                              title="Excluir"
                              aria-label={`Excluir ${area.nome}`}
                              onClick={() => setExcluir(area)}
                            >
                              <Icone nome="lixeira" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabelaRolavel>
        )}
      </section>

      <Modal
        aberto={Boolean(edicao)}
        titulo={edicao?.area ? 'Renomear área' : 'Nova área'}
        aoFechar={() => setEdicao(null)}
      >
        <form onSubmit={enviar} noValidate>
          <Campo label="Nome" obrigatorio>
            <input
              type="text"
              maxLength={80}
              placeholder="Qualidade"
              value={nome}
              onChange={(evento) => setNome(evento.target.value)}
            />
          </Campo>
          <div className="form-acoes">
            <button type="button" className="btn" onClick={() => setEdicao(null)}>
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--primario"
              disabled={salvar.isPending || !nome.trim()}
            >
              {salvar.isPending ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </Modal>

      <ModalConfirmacao
        aberto={Boolean(excluir)}
        titulo="Excluir área"
        mensagem={`Excluir a área "${excluir?.nome}"? Se ela estiver em uso em alguma trilha ou processo, a exclusão é recusada — desative-a nesse caso.`}
        rotuloConfirmar="Excluir"
        perigo
        carregando={remover.isPending}
        aoCancelar={() => setExcluir(null)}
        aoConfirmar={() => excluir && remover.mutate(excluir)}
      />
    </>
  );
}
