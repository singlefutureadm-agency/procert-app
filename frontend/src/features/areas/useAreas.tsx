import { useQuery } from '@tanstack/react-query';

import { chaves } from '@/lib/queryClient';
import type { Area } from '@/types';
import { areasApi } from './api';

/**
 * A lista INTEIRA, ativas e inativas: a tela precisa do nome de uma área já
 * desativada para exibir o que a trilha antiga aponta. Quem escolhe filtra com
 * `OpcoesArea`.
 */
export function useAreas() {
  return useQuery({
    queryKey: chaves.areas(false),
    queryFn: () => areasApi.listar(false),
    staleTime: 5 * 60_000,
  });
}

export function nomeDaArea(areas: Area[] | undefined, id: number | null | undefined) {
  return id ? areas?.find((area) => area.id === id)?.nome : undefined;
}

/**
 * As `<option>` de uma seletora de área. Inativa só aparece se já for o valor
 * atual: sumir com ela trocaria a escolha em silêncio ao reabrir o formulário.
 */
export function OpcoesArea({
  areas,
  valor,
  semPessoas = false,
}: {
  areas: Area[] | undefined;
  valor?: number | null;
  /** Esconde a área do cliente — para vínculo de pessoa da equipe. */
  semPessoas?: boolean;
}) {
  return (
    <>
      {areas
        ?.filter((area) => (area.status === 'ATIVO' || area.id === valor) && !(semPessoas && area.cliente))
        .map((area) => (
          <option key={area.id} value={area.id}>
            {area.nome}
            {area.status === 'INATIVO' ? ' (inativa)' : ''}
          </option>
        ))}
    </>
  );
}
