import { NestExpressApplication } from '@nestjs/platform-express';

import { criarApp, http, prisma } from './utils/aplicacao';
import { Cenario, prepararCenario } from './utils/cenario';

/**
 * Áreas editáveis e o vínculo com a equipe, contra o banco real.
 *
 * O que só o banco prova: a FK `Restrict` que impede excluir área em uso, o
 * `deleteMany + create` do vínculo dentro de um UPDATE só, e a unicidade do
 * nome sem caixa.
 */
describe('Áreas (e2e)', () => {
  let app: NestExpressApplication;
  let c: Cenario;
  const auth = (token: string) => ({ Authorization: token });

  beforeAll(async () => {
    app = await criarApp();
    c = await prepararCenario(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('CLIENTE não alcança as áreas; FUNCIONARIO lê e não escreve', async () => {
    await http(app).get('/api/areas').set(auth(c.clienteDono)).expect(403);
    await http(app).get('/api/areas').set(auth(c.funcionario)).expect(200);
    await http(app)
      .post('/api/areas')
      .set(auth(c.funcionario))
      .send({ nome: 'Metrologia' })
      .expect(403);
  });

  it('nome é único sem caixa', async () => {
    await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'Qualidade' }).expect(201);
    await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'qualidade' }).expect(409);
  });

  it('o vínculo da pessoa substitui a lista inteira e aparece no cadastro', async () => {
    const tec = await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'Técnico' }).expect(201);
    const qual = (await prisma(app).area.findUniqueOrThrow({ where: { nome: 'Qualidade' } })).id;

    const r1 = await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [tec.body.id, qual] })
      .expect(200);
    expect(r1.body.areas.map((a: { area: { nome: string } }) => a.area.nome)).toEqual([
      'Qualidade',
      'Técnico',
    ]);

    // Tirar a Qualidade é mandar a lista sem ela.
    const r2 = await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [tec.body.id] })
      .expect(200);
    expect(r2.body.areas).toHaveLength(1);

    // Omitir não mexe.
    const r3 = await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ telefone: '(11) 90000-0000' })
      .expect(200);
    expect(r3.body.areas).toHaveLength(1);
  });

  it('área inexistente ou do cliente não entra no cadastro da pessoa', async () => {
    const cli = await prisma(app).area.create({ data: { nome: 'Cliente', cliente: true } });

    await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [999999] })
      .expect(400);
    await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [cli.id] })
      .expect(400);

    // E a área do cliente é intocável.
    await http(app).delete(`/api/areas/${cli.id}`).set(auth(c.admin)).expect(400);
    await http(app)
      .patch(`/api/areas/${cli.id}`)
      .set(auth(c.admin))
      .send({ status: 'INATIVO' })
      .expect(400);
  });

  it('área em uso numa trilha não se exclui; desativada, não se escolhe mais', async () => {
    const aud = await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'Auditor' }).expect(201);
    const etapas = [{ nome: 'Auditoria de fábrica', areaId: aud.body.id }];

    await http(app)
      .post('/api/trilhas')
      .set(auth(c.admin))
      .send({ nome: 'Trilha com área', etapas })
      .expect(201);

    await http(app).delete(`/api/areas/${aud.body.id}`).set(auth(c.admin)).expect(409);
    await http(app)
      .patch(`/api/areas/${aud.body.id}`)
      .set(auth(c.admin))
      .send({ status: 'INATIVO' })
      .expect(200);

    const recusa = await http(app)
      .post('/api/trilhas')
      .set(auth(c.admin))
      .send({ nome: 'Outra trilha', etapas })
      .expect(400);
    expect(recusa.body.message).toContain('Área inativa');

    // A lista "apenas ativas" é a que as seletoras usam.
    const ativas = await http(app).get('/api/areas?apenasAtivas=true').set(auth(c.admin)).expect(200);
    expect(ativas.body.map((a: { nome: string }) => a.nome)).not.toContain('Auditor');
  });

  it('manter na pessoa uma área desativada depois não trava a edição', async () => {
    const met = await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'Metrologia' }).expect(201);
    await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [met.body.id] })
      .expect(200);
    await http(app)
      .patch(`/api/areas/${met.body.id}`)
      .set(auth(c.admin))
      .send({ status: 'INATIVO' })
      .expect(200);

    // O formulário reenvia a lista inteira ao salvar qualquer campo.
    await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ telefone: '(11) 91111-1111', areaIds: [met.body.id] })
      .expect(200);
  });

  it('área sem uso se exclui, e o vínculo com a pessoa cai junto', async () => {
    const tmp = await http(app).post('/api/areas').set(auth(c.admin)).send({ nome: 'Temporária' }).expect(201);
    await http(app)
      .patch(`/api/funcionarios/${c.funcionarioId}`)
      .set(auth(c.admin))
      .send({ areaIds: [tmp.body.id] })
      .expect(200);

    await http(app).delete(`/api/areas/${tmp.body.id}`).set(auth(c.admin)).expect(204);
    const vinculos = await prisma(app).funcionarioArea.count({ where: { areaId: tmp.body.id } });
    expect(vinculos).toBe(0);
  });
  /**
   * Expand-contract: enquanto `papel_responsavel` existir, o trigger
   * `sincroniza_area_legado` mantém as duas colunas iguais. É o que deixa o
   * rollback do CD (código antigo, schema novo) ver as áreas, e o que impede
   * o que ele gravar de voltar sem área quando o código novo subir de novo.
   */
  it('a área e o enum legado andam juntos nos dois sentidos', async () => {
    const db = prisma(app);
    const qual = await db.area.upsert({ where: { nome: 'Qualidade' }, create: { nome: 'Qualidade' }, update: {} });
    const trilha = await http(app)
      .post('/api/trilhas')
      .set(auth(c.admin))
      .send({ nome: 'Trilha legado', etapas: [{ nome: 'Etapa', areaId: qual.id }] })
      .expect(201);
    const versao = await db.modeloTrilha.findFirstOrThrow({ where: { trilhaId: trilha.body.id } });

    // Código novo grava área → o enum acompanha.
    const etapa = await db.modeloEtapa.findFirstOrThrow({ where: { modeloTrilhaId: versao.id } });
    expect(etapa.papelResponsavel).toBe('QUALIDADE');

    // Código antigo (rollback) insere só o enum → a área acompanha.
    const antiga = await db.modeloEtapa.create({
      data: { modeloTrilhaId: versao.id, nome: 'Gravada pelo código antigo', ordem: 2, papelResponsavel: 'QUALIDADE' },
    });
    expect(antiga.areaId).toBe(qual.id);

    // Código antigo troca só o enum → a área segue o enum.
    const trocada = await db.modeloEtapa.update({ where: { id: antiga.id }, data: { papelResponsavel: null } });
    expect(trocada.areaId).toBeNull();

    // Área original renomeada: uma escrita qualquer não apaga o enum certo.
    await db.area.update({ where: { id: qual.id }, data: { nome: 'Qualidade renomeada' } });
    const marcada = await db.modeloEtapa.update({ where: { id: etapa.id }, data: { nome: 'Etapa editada' } });
    expect(marcada.papelResponsavel).toBe('QUALIDADE');
    await db.area.update({ where: { id: qual.id }, data: { nome: 'Qualidade' } });

    // Área sem equivalente no enum grava o enum nulo.
    const nova = await db.area.create({ data: { nome: 'Metrologia legado' } });
    const comNova = await db.modeloEtapa.update({ where: { id: etapa.id }, data: { areaId: nova.id } });
    expect(comNova.papelResponsavel).toBeNull();
  });

  /**
   * Responsável por microetapa: a trilha SUGERE a pessoa, o processo copia na
   * abertura e a equipe troca no checklist. A régua é a área efetiva do item.
   */
  describe('responsável por microetapa', () => {
    let qualidade: number;
    let tecnico: number;
    let processoId: number;

    beforeAll(async () => {
      const db = prisma(app);
      qualidade = (await db.area.upsert({ where: { nome: 'Qualidade' }, create: { nome: 'Qualidade' }, update: { status: 'ATIVO' } })).id;
      tecnico = (await db.area.upsert({ where: { nome: 'Técnico' }, create: { nome: 'Técnico' }, update: { status: 'ATIVO' } })).id;
      // O FUNCIONARIO do cenário é da Qualidade; a ADMIN, de nenhuma.
      await db.funcionarioArea.deleteMany({ where: { funcionarioId: c.funcionarioId } });
      await db.funcionarioArea.create({ data: { funcionarioId: c.funcionarioId, areaId: qualidade } });
    });

    const etapas = (responsavelId: number) => [
      {
        nome: 'Ensaio',
        areaId: tecnico,
        microEtapas: [
          // Área própria do item (Qualidade) vence a da etapa (Técnico).
          { nome: 'Receber amostra', areaId: qualidade, responsavelId },
          { nome: 'Executar ensaio' },
        ],
      },
    ];

    it('lista só as pessoas ATIVAS da área', async () => {
      const r = await http(app).get(`/api/areas/${qualidade}/funcionarios`).set(auth(c.funcionario)).expect(200);
      expect(r.body).toEqual([expect.objectContaining({ id: c.funcionarioId })]);
      await http(app).get(`/api/areas/${qualidade}/funcionarios`).set(auth(c.clienteDono)).expect(403);
    });

    it('a trilha recusa sugerir quem não é da área do item', async () => {
      const r = await http(app)
        .post('/api/trilhas')
        .set(auth(c.admin))
        .send({ nome: 'Trilha errada', etapas: etapas(c.adminId) })
        .expect(400);
      expect(r.body.message).toContain('não faz parte da área "Qualidade"');
    });

    it('o processo copia a sugestão da trilha', async () => {
      const trilha = await http(app)
        .post('/api/trilhas')
        .set(auth(c.admin))
        .send({ nome: 'Trilha com responsável', etapas: etapas(c.funcionarioId) })
        .expect(201);
      await http(app)
        .patch(`/api/categorias-processo/${c.categoriaId}/trilha`)
        .set(auth(c.admin))
        .send({ trilhaId: trilha.body.id })
        .expect(200);

      const processo = await http(app)
        .post('/api/processos')
        .set(auth(c.admin))
        .send({ clienteId: c.clienteDonoId, categoriaId: c.categoriaId, nome: 'Processo com checklist' })
        .expect(201);
      processoId = processo.body.id;

      const det = await http(app).get(`/api/certificacoes/processo/${processoId}`).set(auth(c.admin)).expect(200);
      const [receber, executar] = det.body.etapas[0].microEtapas;
      expect(receber.responsavel).toEqual({ id: c.funcionarioId, nome: expect.any(String) });
      expect(receber.area).toEqual({ id: qualidade, nome: 'Qualidade' });
      expect(executar.responsavel).toBeNull();
    });

    it('a equipe troca no checklist; fora da área é recusado; null desatribui', async () => {
      const det = await http(app).get(`/api/certificacoes/processo/${processoId}`).set(auth(c.admin)).expect(200);
      const [receber, executar] = det.body.etapas[0].microEtapas;
      const rota = (id: number) => `/api/certificacoes/micro-etapas/${id}/responsavel`;

      // "Executar ensaio" segue a área da ETAPA (Técnico): o funcionário é só da Qualidade.
      await http(app).patch(rota(executar.id)).set(auth(c.admin)).send({ responsavelId: c.funcionarioId }).expect(400);
      await http(app).patch(rota(receber.id)).set(auth(c.clienteDono)).send({ responsavelId: null }).expect(403);
      await http(app).patch(rota(receber.id)).set(auth(c.admin)).send({}).expect(400);

      const r = await http(app).patch(rota(receber.id)).set(auth(c.funcionario)).send({ responsavelId: null }).expect(200);
      expect(r.body.responsavel).toBeNull();
      const r2 = await http(app).patch(rota(receber.id)).set(auth(c.admin)).send({ responsavelId: c.funcionarioId }).expect(200);
      expect(r2.body.responsavel.id).toBe(c.funcionarioId);
    });

    it('quem saiu da área: a trilha segue editável e o processo novo nasce sem ninguém', async () => {
      const trilha = await http(app)
        .post('/api/trilhas')
        .set(auth(c.admin))
        .send({ nome: 'Trilha da pessoa que saiu', etapas: etapas(c.funcionarioId) })
        .expect(201);
      const versao = await prisma(app).modeloTrilha.findFirstOrThrow({ where: { trilhaId: trilha.body.id } });

      // A pessoa deixa a Qualidade depois de sugerida.
      await prisma(app).funcionarioArea.deleteMany({ where: { funcionarioId: c.funcionarioId } });

      // A tela reenvia a versão inteira: manter não é escolher, e não trava.
      await http(app)
        .patch(`/api/modelos-trilha/${versao.id}/etapas`)
        .set(auth(c.admin))
        .send({ etapas: etapas(c.funcionarioId) })
        .expect(200);

      await http(app)
        .patch(`/api/categorias-processo/${c.categoriaId}/trilha`)
        .set(auth(c.admin))
        .send({ trilhaId: trilha.body.id })
        .expect(200);
      const processo = await http(app)
        .post('/api/processos')
        .set(auth(c.admin))
        .send({ clienteId: c.clienteDonoId, categoriaId: c.categoriaId, nome: 'Processo sem a pessoa' })
        .expect(201);
      const det = await http(app).get(`/api/certificacoes/processo/${processo.body.id}`).set(auth(c.admin)).expect(200);
      expect(det.body.etapas[0].microEtapas[0].responsavel).toBeNull();

      await prisma(app).funcionarioArea.create({ data: { funcionarioId: c.funcionarioId, areaId: qualidade } });
    });
  });
});
