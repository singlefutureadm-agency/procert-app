import { render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { describe, expect, it } from 'vitest';

import { CHAVE_USUARIO } from '@/lib/api';

import { AuthContext, AuthProvider } from './AuthContext';

/**
 * `autenticado` deriva do usuário salvo. Com usuário e sem token, o login
 * devolvia ao painel e todo pedido voltava 401 sem que o interceptor agisse:
 * a tela ficava em "Não foi possível carregar" até alguém limpar o navegador.
 */
function Estado() {
  const contexto = useContext(AuthContext);
  return <span>{contexto?.autenticado ? 'autenticado' : 'anonimo'}</span>;
}

describe('AuthProvider', () => {
  it('usuário salvo sem token não conta como sessão', () => {
    localStorage.removeItem('procert:token');
    localStorage.setItem(CHAVE_USUARIO, '{"id":1,"nome":"Admin","role":"ADMIN"}');

    render(
      <AuthProvider>
        <Estado />
      </AuthProvider>,
    );

    expect(screen.getByText('anonimo')).toBeInTheDocument();
    expect(localStorage.getItem(CHAVE_USUARIO)).toBeNull();
  });
});
