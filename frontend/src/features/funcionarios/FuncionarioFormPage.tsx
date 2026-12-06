import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';

import { CabecalhoPagina } from '@/components/CabecalhoPagina';
import { Campo } from '@/components/Campo';
import { CampoSenha } from '@/components/CampoSenha';
import { CampoArquivo } from '@/components/CampoArquivo';
import { Icone } from '@/components/Icone';
import { Carregando } from '@/components/Carregando';
import { useAreas } from '@/features/areas/useAreas';
import { estadosApi } from '@/features/clientes/api';
import { mensagemDeErro, urlArquivo } from '@/lib/api';
import { paraInputDate } from '@/lib/formatadores';
import { chaves } from '@/lib/queryClient';
import { mascararCep, mascararCpf, mascararTelefone } from '@/lib/mascaras';
import { usePreencherPorCep } from '@/lib/useCep';
import { funcionariosApi, type DadosFuncionario } from './api';

const senhaValida = z
  .string()
  .min(8, 'Mínimo de 8 caracteres.')
  .regex(/\d/, 'Inclua ao menos um número.')
  .regex(/[A-Za-zÀ-ÿ]/, 'Inclua ao menos uma letra.');

const esquema = z.object({
  nome: z.string().min(3, 'Informe o nome completo.'),
  email: z.string().email('Informe um e-mail válido.'),
  /* Opcional aqui porque na EDIÇÃO em branco significa "manter a senha".
     Na criação, ver `esquemaDoModo`. */
  senha: z.union([senhaValida, z.literal('')]).optional(),
  role: z.enum(['ADMIN', 'FUNCIONARIO']),
  cpf: z.string().optional(),
  dataNascimento: z.string().optional(),
  telefone: z.string().optional(),
  cep: z
    .union([z.string().regex(/^\d{5}-?\d{3}$/, 'CEP inválido.'), z.literal('')])
    .optional(),
  endereco: z.string().optional(),
  bairro: z.string().optional(),
  cidade: z.string().optional(),
  estadoId: z.string().optional(),
});

type Formulario = z.infer<typeof esquema>;

/**
 * Senha é obrigatória ao criar e opcional ao editar — sem isto o zod deixava
 * passar um cadastro sem senha e só o backend recusava, com erro genérico e
 * sem marcar o campo. Mesmo caso do formulário de clientes.
 */
function esquemaDoModo(editando: boolean) {
  return editando ? esquema : esquema.extend({ senha: senhaValida });
}

export function FuncionarioFormPage() {
  const { id } = useParams();
  const funcionarioId = id ? Number(id) : undefined;
  const editando = Boolean(funcionarioId);

  const navegar = useNavigate();
  const queryClient = useQueryClient();
  const [foto, setFoto] = useState<File | null>(null);
  /* Fora do react-hook-form: grupo de caixas com um item só viraria booleano
     no RHF, e a lista de ids é o que vai no payload. */
  const [areaIds, setAreaIds] = useState<number[]>([]);
  const { data: areas } = useAreas();

  const { data: estados } = useQuery({
    queryKey: chaves.estados,
    queryFn: estadosApi.listar,
    staleTime: Infinity,
  });

  const { data: integrante, isLoading } = useQuery({
    queryKey: chaves.funcionario(funcionarioId!),
    queryFn: () => funcionariosApi.buscar(funcionarioId!),
    enabled: editando,
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<Formulario>({
    resolver: zodResolver(esquemaDoModo(editando)),
    defaultValues: { role: 'FUNCIONARIO' },
  });

  /* Mesma razão do formulário de clientes: o valor tem de chegar mascarado ao
     react-hook-form, porque é ele que vai para o payload. */
  const aoDigitar =
    (campo: 'cpf' | 'telefone' | 'cep', mascara: (v: string) => string) =>
    (evento: ChangeEvent<HTMLInputElement>) =>
      setValue(campo, mascara(evento.target.value), { shouldDirty: true });

  /* Preenchimento por CEP. `definir` e `valorAtual` estreitam o setValue/
     getValues do react-hook-form para os campos de endereço — o hook serve os
     dois formulários, que têm esquemas diferentes e o mesmo endereço. */
  const { consultar: consultarCep, consultando: consultandoCep } = usePreencherPorCep({
    definir: (campo, valor) => setValue(campo, valor, { shouldDirty: true }),
    valorAtual: (campo) => getValues(campo),
    estados,
  });

  useEffect(() => {
    if (!integrante) return;

    reset({
      nome: integrante.nome,
      email: integrante.email,
      senha: '',
      role: integrante.role,
      cpf: integrante.cpf ?? '',
      dataNascimento: paraInputDate(integrante.dataNascimento),
      telefone: integrante.telefone ?? '',
      cep: integrante.cep ?? '',
      endereco: integrante.endereco ?? '',
      bairro: integrante.bairro ?? '',
      cidade: integrante.cidade ?? '',
      estadoId: integrante.estadoId ? String(integrante.estadoId) : '',
    });
    setAreaIds(integrante.areas.map(({ area }) => area.id));
  }, [integrante, reset]);

  const salvar = useMutation({
    mutationFn: async (formulario: Formulario) => {
      const dados: DadosFuncionario = {
        nome: formulario.nome,
        email: formulario.email,
        role: formulario.role,
        tipoPessoa: 'FISICA',
        cpf: formulario.cpf || undefined,
        dataNascimento: formulario.dataNascimento || undefined,
        telefone: formulario.telefone || undefined,
        cep: formulario.cep || undefined,
        endereco: formulario.endereco || undefined,
        bairro: formulario.bairro || undefined,
        cidade: formulario.cidade || undefined,
        estadoId: formulario.estadoId ? Number(formulario.estadoId) : undefined,
        areaIds,
        ...(formulario.senha ? { senha: formulario.senha } : {}),
      };

      const registro = editando
        ? await funcionariosApi.atualizar(funcionarioId!, dados)
        : await funcionariosApi.criar(dados);

      if (foto) {
        await funcionariosApi.enviarFoto(registro.id, foto);
      }

      return registro;
    },
    onSuccess: () => {
      toast.success(editando ? 'Cadastro atualizado.' : 'Integrante cadastrado.');
      void queryClient.invalidateQueries({ queryKey: ['funcionarios'] });
      // As seletoras de responsável e a contagem de pessoas por área vêm daqui.
      void queryClient.invalidateQueries({ queryKey: ['areas'] });
      navegar('/equipe');
    },
    onError: (erro) => toast.error(mensagemDeErro(erro)),
  });

  if (editando && isLoading) return <Carregando />;

  return (
    <>
      <CabecalhoPagina
        titulo={editando ? 'Editar integrante' : 'Novo integrante'}
        descricao="Administradores têm acesso total; funcionários não gerenciam a equipe."
        acoes={
          <Link to="/equipe" className="btn">
            <Icone nome="seta-esquerda" tamanho={16} />
            Voltar
          </Link>
        }
      />

      <form
        className="formulario"
        onSubmit={handleSubmit((dados) => salvar.mutate(dados))}
        noValidate
      >
        <fieldset className="secao-form">
          <legend>Acesso</legend>
          <div className="form-grade">
            <Campo label="Nome completo" erro={errors.nome?.message} obrigatorio>
              <input type="text" {...register('nome')} />
            </Campo>

            <Campo label="E-mail (login)" erro={errors.email?.message} obrigatorio>
              <input type="email" autoComplete="off" {...register('email')} />
            </Campo>

            <Campo label="Papel" erro={errors.role?.message} obrigatorio>
              <select {...register('role')}>
                <option value="FUNCIONARIO">Funcionário</option>
                <option value="ADMIN">Administrador</option>
              </select>
            </Campo>

            <Campo
              label={editando ? 'Nova senha' : 'Senha'}
              erro={errors.senha?.message}
              dica={
                editando
                  ? 'Preencha apenas se quiser alterar.'
                  : 'Mínimo de 8 caracteres, com letras e números.'
              }
              obrigatorio={!editando}
            >
              <CampoSenha autoComplete="new-password" {...register('senha')} />
            </Campo>
          </div>
        </fieldset>

        <fieldset className="secao-form">
          <legend>Áreas de trabalho</legend>
          <p className="texto-pequeno texto-fraco">
            De quais áreas a pessoa faz parte. Define quem pode ficar responsável
            pelos itens do checklist de cada área — não muda o que ela acessa no
            painel.
          </p>
          {areas?.some((area) => !area.cliente && (area.status === 'ATIVO' || areaIds.includes(area.id))) ? (
            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', margin: '4px 0 8px' }}>
              {areas
                .filter((area) => !area.cliente && (area.status === 'ATIVO' || areaIds.includes(area.id)))
                .map((area) => (
                  <label key={area.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={areaIds.includes(area.id)}
                      onChange={(evento) =>
                        setAreaIds((atual) =>
                          evento.target.checked
                            ? [...atual, area.id]
                            : atual.filter((id) => id !== area.id),
                        )
                      }
                    />
                    <span className="texto-pequeno">
                      {area.nome}
                      {area.status === 'INATIVO' ? ' (inativa)' : ''}
                    </span>
                  </label>
                ))}
            </div>
          ) : (
            <p className="texto-pequeno">
              Nenhuma área cadastrada. Cadastre em{' '}
              <Link to="/equipe/areas">Equipe interna › Áreas</Link>.
            </p>
          )}
        </fieldset>

        <fieldset className="secao-form">
          <legend>Dados pessoais</legend>
          <div className="form-grade">
            <Campo label="CPF">
              <input
                type="text"
                placeholder="000.000.000-00"
                inputMode="numeric"
                {...register('cpf')}
                onChange={aoDigitar('cpf', mascararCpf)}
              />
            </Campo>
            <Campo label="Data de nascimento">
              <input type="date" {...register('dataNascimento')} />
            </Campo>
            <Campo label="Telefone">
              <input
                type="tel"
                placeholder="(11) 90000-0000"
                inputMode="numeric"
                {...register('telefone')}
                onChange={aoDigitar('telefone', mascararTelefone)}
              />
            </Campo>
          </div>
        </fieldset>

        <fieldset className="secao-form">
          <legend>Endereço</legend>
          <div className="form-grade">
            <Campo
              label={consultandoCep ? 'CEP (buscando…)' : 'CEP'}
              erro={errors.cep?.message}
            >
              <input
                type="text"
                placeholder="00000-000"
                inputMode="numeric"
                {...register('cep')}
                onChange={(evento) => {
                  aoDigitar('cep', mascararCep)(evento);
                  void consultarCep(evento.target.value);
                }}
              />
            </Campo>
            <Campo label="Logradouro">
              <input type="text" {...register('endereco')} />
            </Campo>
            <Campo label="Bairro">
              <input type="text" {...register('bairro')} />
            </Campo>
            <Campo label="Cidade">
              <input type="text" {...register('cidade')} />
            </Campo>
            <Campo label="UF">
              <select {...register('estadoId')}>
                <option value="">Selecione...</option>
                {estados?.map((estado) => (
                  <option key={estado.id} value={estado.id}>
                    {estado.sigla} — {estado.nome}
                  </option>
                ))}
              </select>
            </Campo>
          </div>
        </fieldset>

        <fieldset className="secao-form">
          <legend>Foto</legend>
          <div className="linha-flex">
            {integrante?.fotoUrl && (
              <img className="avatar" src={urlArquivo(integrante.fotoUrl)} alt="Foto atual" />
            )}
            <CampoArquivo
              rotulo="Enviar imagem"
              dica="JPG, PNG ou WebP. Imagens grandes são reduzidas automaticamente."
              aceita="image/jpeg,image/png,image/webp"
              aoEscolher={setFoto}
            />
          </div>
        </fieldset>

        <div className="form-acoes">
          <Link to="/equipe" className="btn">
            Cancelar
          </Link>
          <button type="submit" className="btn btn--primario" disabled={salvar.isPending}>
            {salvar.isPending ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      </form>
    </>
  );
}
