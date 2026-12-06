import { api } from '@/lib/api';
import type { Area, StatusRegistro } from '@/types';

export const areasApi = {
  /** `apenasAtivas` é o que as seletoras usam: área inativa não se escolhe mais. */
  listar: async (apenasAtivas = false) => {
    const { data } = await api.get<Area[]>('/areas', { params: { apenasAtivas } });
    return data;
  },

  /** Pessoas ATIVAS da área: a lista de escolha do responsável por item. */
  listarFuncionarios: async (id: number) => {
    const { data } = await api.get<{ id: number; nome: string }[]>(`/areas/${id}/funcionarios`);
    return data;
  },

  criar: async (nome: string) => {
    const { data } = await api.post<Area>('/areas', { nome });
    return data;
  },

  atualizar: async (id: number, dados: { nome?: string; status?: StatusRegistro }) => {
    const { data } = await api.patch<Area>(`/areas/${id}`, dados);
    return data;
  },

  remover: async (id: number) => {
    await api.delete(`/areas/${id}`);
  },
};
