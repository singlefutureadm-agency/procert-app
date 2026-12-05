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
});
