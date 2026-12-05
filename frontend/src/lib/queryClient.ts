import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (tentativas, erro) => {
        // Não insiste em erros de autorização/validação.
        const status = (erro as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) return false;
        return tentativas < 2;
      },
    },
    mutations: { retry: false },
  },
});

/** Chaves de cache centralizadas — evita strings soltas pelo código. */
export const chaves = {
  perfil: ['perfil'] as const,
  dashboard: ['dashboard'] as const,
  /* Chave única para os três gráficos: o payload é um só, então trocar de
     Acompanhamento para Certificados aproveita o cache em vez de refazer a
     conta no servidor. */
  graficos: ['dashboard', 'graficos'] as const,
  estados: ['estados'] as const,
  /** Catálogo curto, sem paginação: as seletoras de trilha e cadastro usam a lista inteira. */
  areas: (apenasAtivas = false) => ['areas', { apenasAtivas }] as const,
  /** Quem pode ser responsável por item da área — a seletora do checklist. */
  funcionariosDaArea: (areaId: number) => ['areas', areaId, 'funcionarios'] as const,
  /*
   * O contador do badge tem chave PRÓPRIA, fora do prefixo da lista.
   *
   * Ele é consultado em intervalo curto e de toda tela; sob o mesmo prefixo, um
   * `invalidate` da lista refaria o contador e vice-versa — dois pedidos onde
   * um bastava, a cada marcação de leitura.
   */
  notificacoesNaoLidas: ['notificacoes', 'nao-lidas'] as const,
  notificacoes: (filtros?: unknown) =>
    ['notificacoes', 'lista', filtros ?? {}] as const,
  aparencia: ['aparencia'] as const,
  clientes: (filtros?: unknown) => ['clientes', filtros ?? {}] as const,
  cliente: (id: number) => ['clientes', id] as const,
  clientesResumo: ['clientes', 'resumo'] as const,
  funcionarios: (filtros?: unknown) => ['funcionarios', filtros ?? {}] as const,
  funcionario: (id: number) => ['funcionarios', id] as const,
  funcionariosResumo: ['funcionarios', 'resumo'] as const,
  relatorioEquipe: (filtros?: unknown) =>
    ['relatorios', 'equipe', filtros ?? {}] as const,
  comparativoProcessos: (filtros?: unknown) =>
    ['relatorios', 'processos', filtros ?? {}] as const,
  comparativoClientes: (filtros?: unknown) =>
    ['relatorios', 'clientes', filtros ?? {}] as const,
  tempoCiclo: (filtros?: unknown) =>
    ['relatorios', 'tempo-ciclo', filtros ?? {}] as const,
  processos: (filtros?: unknown) => ['processos', filtros ?? {}] as const,
  processo: (id: number) => ['processos', id] as const,
  categorias: (filtros?: unknown) => ['categorias', filtros ?? {}] as const,
  categoria: (id: number) => ['categorias', id] as const,
  categoriasResumo: ['categorias', 'resumo'] as const,
  trilhas: (filtros?: unknown) => ['trilhas', filtros ?? {}] as const,
  trilha: (id: number) => ['trilhas', id] as const,
  trilhasResumo: ['trilhas', 'resumo'] as const,
  /*
   * As versões pendem da TRILHA, não mais da categoria. A chave precisou mudar
   * junto: sob o prefixo antigo (`['categorias', id, ...]`) o invalidate de
   * categoria continuaria limpando a lista certa por acidente, e o de trilha
   * nunca a alcançaria — a lista ficaria velha na tela sem erro nenhum.
   */
  modelosTrilha: (trilhaId: number) =>
    ['trilhas', trilhaId, 'modelos-trilha'] as const,
  certificados: (filtros?: unknown) => ['certificados', filtros ?? {}] as const,
  certificadosEmRisco: (dias: number, pagina: number) =>
    ['certificados', 'em-risco', dias, pagina] as const,
  certificadosDoProcesso: (processoId: number) =>
    ['certificados', 'processo', processoId] as const,
  naoConformidades: (filtros?: unknown) =>
    ['nao-conformidades', filtros ?? {}] as const,
  versaoTrilha: (processoId: number) =>
    ['certificacoes', 'processo', processoId, 'versao-trilha'] as const,
  certificacoes: (filtros?: unknown) => ['certificacoes', filtros ?? {}] as const,
  certificacao: (processoId: number) => ['certificacoes', 'processo', processoId] as const,
  /**
   * Quadro de processos. Prefixo próprio (`'quadro'` no segundo segmento) para
   * não colidir com `certificacoes(filtros)`: as duas telas leem endpoints
   * diferentes com filtros de formatos diferentes, e uma chave compartilhada
   * faria a lista servir cache ao quadro — que renderizaria vazio, sem erro.
   */
  quadroProcessos: (filtros?: unknown) =>
    ['certificacoes', 'quadro', filtros ?? {}] as const,
};
