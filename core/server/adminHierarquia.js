// Administração › Hierarquia: Regional (topo, fixo: BCERO/BPRSC/BRSSO) > Distrito (a cidade, nível
// funcional) e a cadeia Supervisor > Líder > Auditor, vinculada ao Distrito. Serve para restringir, quando um
// Líder escolhe uma pessoa em outro sistema (Adiantamento, Viagem, "motorista" em Frotas, "colaborador" em
// Equipamentos), a lista aos auditores vinculados a ele. Montado dentro do adminRouter (só administradores,
// só no site) — ver admin.js.
import { pg } from './pg.js';
import { a } from './auth.js';
import { auditar, ipDe } from './lib/seguranca.js';

const txt = (v, max) => String(v ?? '').trim().slice(0, max);

async function arvore() {
  const [regionais, distritos, supervisores, lideres, auditores] = await Promise.all([
    pg.all('SELECT id, nome FROM hierarquia_regionais ORDER BY nome'),
    pg.all('SELECT id, regional_id, nome FROM hierarquia_distritos ORDER BY nome'),
    pg.all(`SELECT s.id, s.distrito_id, s.user_id, u.name AS nome, u.email FROM hierarquia_supervisores s
      JOIN users u ON u.id = s.user_id ORDER BY u.name`),
    pg.all(`SELECT l.id, l.supervisor_id, l.user_id, u.name AS nome, u.email FROM hierarquia_lideres l
      JOIN users u ON u.id = l.user_id ORDER BY u.name`),
    pg.all(`SELECT a.id, a.lider_id, a.banco_id, b.nome, b.cpf FROM hierarquia_auditores a
      JOIN contratacao_banco b ON b.id = a.banco_id ORDER BY b.nome`),
  ]);
  const porRegional = new Map();
  for (const d of distritos) { if (!porRegional.has(d.regional_id)) porRegional.set(d.regional_id, []); porRegional.get(d.regional_id).push(d); }
  return {
    regionais: regionais.map((r) => ({ ...r, distritos: porRegional.get(r.id) || [] })),
    supervisores, lideres, auditores,
  };
}

export function rotasHierarquia(r) {
  r.get('/hierarquia', a(async (_req, res) => res.json(await arvore())));

  // Busca para o seletor de auditor (pessoa do banco da Contratação). Sem termo (campo em foco, ainda sem
  // digitar nada): devolve uma lista já pronta, pra aparecer assim que a pessoa clica no campo.
  r.get('/hierarquia/banco-pessoas', a(async (req, res) => {
    const termo = txt(req.query.q, 80);
    if (!termo) return res.json(await pg.all(`SELECT id, nome, cpf, funcao, demitido FROM contratacao_banco ORDER BY demitido, nome LIMIT 30`));
    const q = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    res.json(await pg.all(`SELECT id, nome, cpf, funcao, demitido FROM contratacao_banco
      WHERE nome ILIKE ? ORDER BY demitido, nome LIMIT 30`, q));
  }));

  // ---------- Regionais ----------
  r.post('/hierarquia/regionais', a(async (req, res) => {
    const nome = txt(req.body?.nome, 80);
    if (!nome) return res.status(400).json({ error: 'Informe o nome da regional.' });
    if (await pg.get('SELECT 1 FROM hierarquia_regionais WHERE lower(nome) = lower(?)', nome)) return res.status(409).json({ error: 'Já existe uma regional com esse nome.' });
    const reg = await pg.get('INSERT INTO hierarquia_regionais (nome) VALUES (?) RETURNING id', nome);
    await auditar('hierarquia_regional_criada', { usuario: req.user, ip: ipDe(req), detalhe: nome });
    res.status(201).json(reg);
  }));

  r.put('/hierarquia/regionais/:id', a(async (req, res) => {
    const id = Number(req.params.id);
    const nome = txt(req.body?.nome, 80);
    if (!nome) return res.status(400).json({ error: 'Informe o nome da regional.' });
    if (await pg.get('SELECT 1 FROM hierarquia_regionais WHERE lower(nome) = lower(?) AND id <> ?', nome, id)) return res.status(409).json({ error: 'Já existe uma regional com esse nome.' });
    const r1 = await pg.run('UPDATE hierarquia_regionais SET nome = ? WHERE id = ?', nome, id);
    if (!r1.rowCount) return res.status(404).json({ error: 'Regional não encontrada.' });
    await auditar('hierarquia_regional_alterada', { usuario: req.user, ip: ipDe(req), detalhe: nome });
    res.json({ ok: true });
  }));

  r.delete('/hierarquia/regionais/:id', a(async (req, res) => {
    const reg = await pg.get('SELECT nome FROM hierarquia_regionais WHERE id = ?', Number(req.params.id));
    if (!reg) return res.status(404).json({ error: 'Regional não encontrada.' });
    await pg.run('DELETE FROM hierarquia_regionais WHERE id = ?', Number(req.params.id));
    await auditar('hierarquia_regional_excluida', { usuario: req.user, ip: ipDe(req), detalhe: reg.nome });
    res.json({ ok: true });
  }));

  // ---------- Distritos (cidade) ----------
  r.post('/hierarquia/regionais/:id/distritos', a(async (req, res) => {
    const regionalId = Number(req.params.id);
    const nome = txt(req.body?.nome, 80);
    if (!nome) return res.status(400).json({ error: 'Informe o nome do distrito.' });
    if (!(await pg.get('SELECT 1 FROM hierarquia_regionais WHERE id = ?', regionalId))) return res.status(404).json({ error: 'Regional não encontrada.' });
    const d = await pg.get('INSERT INTO hierarquia_distritos (regional_id, nome) VALUES (?, ?) RETURNING id', regionalId, nome);
    await auditar('hierarquia_distrito_criado', { usuario: req.user, ip: ipDe(req), detalhe: nome });
    res.status(201).json(d);
  }));

  r.put('/hierarquia/distritos/:id', a(async (req, res) => {
    const id = Number(req.params.id);
    const nome = txt(req.body?.nome, 80);
    if (!nome) return res.status(400).json({ error: 'Informe o nome do distrito.' });
    const r1 = await pg.run('UPDATE hierarquia_distritos SET nome = ? WHERE id = ?', nome, id);
    if (!r1.rowCount) return res.status(404).json({ error: 'Distrito não encontrado.' });
    await auditar('hierarquia_distrito_alterado', { usuario: req.user, ip: ipDe(req), detalhe: nome });
    res.json({ ok: true });
  }));

  r.delete('/hierarquia/distritos/:id', a(async (req, res) => {
    const d = await pg.get('SELECT nome FROM hierarquia_distritos WHERE id = ?', Number(req.params.id));
    if (!d) return res.status(404).json({ error: 'Distrito não encontrado.' });
    await pg.run('DELETE FROM hierarquia_distritos WHERE id = ?', Number(req.params.id));
    await auditar('hierarquia_distrito_excluido', { usuario: req.user, ip: ipDe(req), detalhe: d.nome });
    res.json({ ok: true });
  }));

  // ---------- Supervisores ----------
  r.post('/hierarquia/supervisores', a(async (req, res) => {
    const distritoId = Number(req.body?.distrito_id) || 0;
    const userId = Number(req.body?.user_id) || 0;
    if (!(await pg.get('SELECT 1 FROM hierarquia_distritos WHERE id = ?', distritoId))) return res.status(400).json({ error: 'Escolha um distrito.' });
    const u = await pg.get('SELECT name FROM users WHERE id = ? AND active', userId);
    if (!u) return res.status(400).json({ error: 'Escolha uma conta ativa.' });
    if (await pg.get('SELECT 1 FROM hierarquia_lideres WHERE user_id = ?', userId)) return res.status(409).json({ error: `${u.name} já é líder em algum distrito — não pode ser supervisor(a) também.` });
    if (await pg.get('SELECT 1 FROM hierarquia_supervisores WHERE user_id = ? AND distrito_id = ?', userId, distritoId)) return res.status(409).json({ error: `${u.name} já é supervisor(a) nesse distrito.` });
    const s = await pg.get('INSERT INTO hierarquia_supervisores (distrito_id, user_id) VALUES (?, ?) RETURNING id', distritoId, userId);
    await auditar('hierarquia_supervisor_vinculado', { usuario: req.user, ip: ipDe(req), detalhe: u.name });
    res.status(201).json(s);
  }));

  r.delete('/hierarquia/supervisores/:id', a(async (req, res) => {
    const s = await pg.get(`SELECT u.name FROM hierarquia_supervisores s JOIN users u ON u.id = s.user_id WHERE s.id = ?`, Number(req.params.id));
    if (!s) return res.status(404).json({ error: 'Vínculo não encontrado.' });
    await pg.run('DELETE FROM hierarquia_supervisores WHERE id = ?', Number(req.params.id));
    await auditar('hierarquia_supervisor_desvinculado', { usuario: req.user, ip: ipDe(req), detalhe: s.name });
    res.json({ ok: true });
  }));

  // ---------- Líderes ----------
  r.post('/hierarquia/lideres', a(async (req, res) => {
    const supervisorId = Number(req.body?.supervisor_id) || 0;
    const userId = Number(req.body?.user_id) || 0;
    if (!(await pg.get('SELECT 1 FROM hierarquia_supervisores WHERE id = ?', supervisorId))) return res.status(400).json({ error: 'Escolha um supervisor.' });
    const u = await pg.get('SELECT name FROM users WHERE id = ? AND active', userId);
    if (!u) return res.status(400).json({ error: 'Escolha uma conta ativa.' });
    if (await pg.get('SELECT 1 FROM hierarquia_supervisores WHERE user_id = ?', userId)) return res.status(409).json({ error: `${u.name} já é supervisor(a) em algum distrito — não pode ser líder também.` });
    if (await pg.get('SELECT 1 FROM hierarquia_lideres WHERE user_id = ? AND supervisor_id = ?', userId, supervisorId)) return res.status(409).json({ error: `${u.name} já é líder sob esse supervisor.` });
    const l = await pg.get('INSERT INTO hierarquia_lideres (supervisor_id, user_id) VALUES (?, ?) RETURNING id', supervisorId, userId);
    await auditar('hierarquia_lider_vinculado', { usuario: req.user, ip: ipDe(req), detalhe: u.name });
    res.status(201).json(l);
  }));

  r.delete('/hierarquia/lideres/:id', a(async (req, res) => {
    const l = await pg.get(`SELECT u.name FROM hierarquia_lideres l JOIN users u ON u.id = l.user_id WHERE l.id = ?`, Number(req.params.id));
    if (!l) return res.status(404).json({ error: 'Vínculo não encontrado.' });
    await pg.run('DELETE FROM hierarquia_lideres WHERE id = ?', Number(req.params.id));
    await auditar('hierarquia_lider_desvinculado', { usuario: req.user, ip: ipDe(req), detalhe: l.name });
    res.json({ ok: true });
  }));

  // ---------- Auditores (pessoa do banco da Contratação) ----------
  r.post('/hierarquia/auditores', a(async (req, res) => {
    const liderId = Number(req.body?.lider_id) || 0;
    const bancoId = Number(req.body?.banco_id) || 0;
    if (!(await pg.get('SELECT 1 FROM hierarquia_lideres WHERE id = ?', liderId))) return res.status(400).json({ error: 'Escolha um líder.' });
    const b = await pg.get('SELECT nome FROM contratacao_banco WHERE id = ?', bancoId);
    if (!b) return res.status(400).json({ error: 'Escolha uma pessoa válida.' });
    if (await pg.get('SELECT 1 FROM hierarquia_auditores WHERE lider_id = ? AND banco_id = ?', liderId, bancoId)) return res.status(409).json({ error: `${b.nome} já está vinculado(a) a este líder.` });
    const v = await pg.get('INSERT INTO hierarquia_auditores (lider_id, banco_id) VALUES (?, ?) RETURNING id', liderId, bancoId);
    await auditar('hierarquia_auditor_vinculado', { usuario: req.user, ip: ipDe(req), detalhe: b.nome });
    res.status(201).json(v);
  }));

  r.delete('/hierarquia/auditores/:id', a(async (req, res) => {
    const v = await pg.get(`SELECT b.nome FROM hierarquia_auditores a JOIN contratacao_banco b ON b.id = a.banco_id WHERE a.id = ?`, Number(req.params.id));
    if (!v) return res.status(404).json({ error: 'Vínculo não encontrado.' });
    await pg.run('DELETE FROM hierarquia_auditores WHERE id = ?', Number(req.params.id));
    await auditar('hierarquia_auditor_desvinculado', { usuario: req.user, ip: ipDe(req), detalhe: v.nome });
    res.json({ ok: true });
  }));
}
