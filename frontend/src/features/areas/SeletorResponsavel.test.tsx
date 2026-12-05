import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { rotuloResponsavel, SeletorResponsavel } from './SeletorResponsavel';

vi.mock('./api', () => ({
  areasApi: {
    // Função comum, não vi.fn(): o reset de mocks entre casos zeraria o retorno.
    listarFuncionarios: async () => [{ id: 7, nome: 'Carlos' }],
  },
}));

function montar(valor: number | null, nomeAtual?: string) {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <SeletorResponsavel
        id="r"
        rotulo="Responsável por Receber amostra"
        areaId={3}
        valor={valor}
        nomeAtual={nomeAtual}
        aoMudar={() => {}}
      />
    </QueryClientProvider>,
  );
  return screen.getByLabelText('Responsável por Receber amostra') as HTMLSelectElement;
}

describe('SeletorResponsavel', () => {
  it('oferece as pessoas da área', async () => {
    montar(null);
    expect(await screen.findByRole('option', { name: 'Carlos' })).toBeInTheDocument();
  });

  /**
   * A pessoa que saiu da área continua escolhida e visível. Sumir com ela
   * deixaria o `<select>` mostrando "Sem responsável" sobre um item que tem
   * dono — e a próxima troca qualquer apagaria o vínculo sem ninguém decidir.
   */
  it('mantém marcada a escolha que já não está na área', async () => {
    const seletor = montar(9, 'Miguel');
    await screen.findByRole('option', { name: 'Carlos' });
    expect(seletor.value).toBe('9');
    expect(screen.getByRole('option', { name: 'Miguel (fora da área)' })).toBeInTheDocument();
  });

  // Antes de a lista chegar, vazia não quer dizer "fora da área".
  it('enquanto carrega, não acusa "fora da área"', () => {
    const seletor = montar(7, 'Carlos');
    expect(seletor.value).toBe('7');
    expect(screen.queryByText(/fora da área/)).not.toBeInTheDocument();
  });

  it('o rótulo junta pessoa e área no formato único', () => {
    expect(rotuloResponsavel('Miguel', 'Qualidade')).toBe('Miguel — Qualidade');
    expect(rotuloResponsavel('Miguel', null)).toBe('Miguel');
  });
});
