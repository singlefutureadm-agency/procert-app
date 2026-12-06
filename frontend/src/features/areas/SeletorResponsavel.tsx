import { useQuery } from '@tanstack/react-query';

import { funcionariosApi } from '@/features/funcionarios/api';
import { chaves } from '@/lib/queryClient';
import { areasApi } from './api';

/** "Miguel — Qualidade": o formato único de responsável por item, em toda tela. */
export function rotuloResponsavel(nome: string, area?: string | null) {
  return area ? `${nome} — ${area}` : nome;
}

/**
 * Seletora de pessoa para um item do checklist, filtrada pela área EFETIVA do
 * item (a dele, ou a da etapa). Sem área, oferece a equipe ativa inteira.
 *
 * A escolha atual que não está mais na lista (saiu da área, foi desativada)
 * continua visível e marcada "fora da área": sumir com ela trocaria o
 * responsável em silêncio ao salvar outro campo.
 */
export function SeletorResponsavel({
  id,
  rotulo,
  areaId,
  valor,
  nomeAtual,
  desabilitado,
  className,
  aoMudar,
}: {
  id: string;
  /** Rótulo para leitor de tela — a linha costuma não ter espaço para um visível. */
  rotulo: string;
  areaId?: number | null;
  valor?: number | null;
  nomeAtual?: string;
  desabilitado?: boolean;
  className?: string;
  aoMudar: (responsavelId: number | null) => void;
}) {
  const daArea = useQuery({
    queryKey: chaves.funcionariosDaArea(areaId ?? 0),
    queryFn: () => areasApi.listarFuncionarios(areaId!),
    enabled: Boolean(areaId),
    staleTime: 60_000,
  });
  const equipe = useQuery({
    queryKey: chaves.funcionariosResumo,
    queryFn: funcionariosApi.listarResumido,
    enabled: !areaId,
    staleTime: 60_000,
  });
  const consulta = areaId ? daArea : equipe;
  const pessoas = consulta.data ?? [];
  // Só depois de carregar: lista vazia por carregamento não é "fora da área".
  const foraDaLista = valor && consulta.isSuccess && !pessoas.some((p) => p.id === valor);
  const naoCarregou = valor && !consulta.isSuccess;

  return (
    <>
      <label className="apenas-leitor-tela" htmlFor={id}>
        {rotulo}
      </label>
      <select
        id={id}
        className={className}
        value={valor ?? ''}
        disabled={desabilitado}
        onChange={(evento) => aoMudar(evento.target.value ? Number(evento.target.value) : null)}
      >
        <option value="">{areaId && !pessoas.length ? 'Ninguém na área' : 'Sem responsável'}</option>
        {naoCarregou && <option value={valor}>{nomeAtual ?? '…'}</option>}
        {foraDaLista && (
          <option value={valor}>{nomeAtual ?? `#${valor}`} (fora da área)</option>
        )}
        {pessoas.map((pessoa) => (
          <option key={pessoa.id} value={pessoa.id}>
            {pessoa.nome}
          </option>
        ))}
      </select>
    </>
  );
}
