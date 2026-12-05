// Backend do sistema Adiantamento.
//
// 1ª solicitação: criada sozinha quando a pessoa é anexada numa vaga (Contratação) — fica em aberto para o RH
// aprovar ou desconsiderar, do início da pessoa até o sábado daquela semana.
// 2ª em diante: criada pelo próprio líder, que só escolhe a pessoa e o auditor (que fica registrado, não aprova)
// — quem aprova é o líder, não o RH. O período (Domingo a Sábado, ou Domingo até o último dia da pessoa) é sempre
// calculado sozinho, encadeado a partir do fim da última solicitação dela (ver proximoPeriodo): o líder nunca
// escolhe datas, para não sobrepor/duplicar períodos.
// Toda semana o RH pega as aprovadas (de qualquer origem) e marca como pagas.
import migrations from './migrations.js';
import {
  RuleError, isDate, brDate, brMoney, parseValor, codigo, diasEntre, proximoSabado, domingoDaSemana, addDias, config, totalDe, log, ids,
} from './regras.js';

export default {
  banco: 'postgres',
  migrations,

  async summary({ db, user, isCentral }) {
    if (isCentral) {
      const r = await db.get("SELECT COUNT(*) FILTER (WHERE status = 'em_aberto') AS pend, COUNT(*) FILTER (WHERE status = 'aprovado' AND pago_em IS NULL) AS pagar FROM adiantamento_solicitacoes");
      return `${r.pend} em aberto · ${r.pagar} aprovado(s) a pagar`;
    }
    const r = await db.get("SELECT COUNT(*) FILTER (WHERE status = 'em_aberto') AS pend FROM adiantamento_solicitacoes WHERE criado_por = ?", user.id);
    return `${r.pend} solicitação(ões) em aberto`;
  },

  async notificacoes({ db, isCentral, isSolicitante, user }) {
    const out = [];
    if (isCentral) {
      const r = await db.get("SELECT COUNT(*) FILTER (WHERE status = 'em_aberto' AND origem = 'rh') AS analisar, COUNT(*) FILTER (WHERE status = 'aprovado' AND pago_em IS NULL) AS pagar FROM adiantamento_solicitacoes");
      out.push({ central: true, qtd: r.analisar, texto: 'adiantamento(s) da 1ª solicitação para analisar' });
      out.push({ link: 'central', qtd: r.pagar, texto: 'adiantamento(s) aprovado(s) a pagar' });
    }
    if (isSolicitante) {
      const r = await db.get("SELECT COUNT(*) FILTER (WHERE status = 'em_aberto') AS pend FROM adiantamento_solicitacoes WHERE criado_por = ?", user.id);
      out.push({ link: 'solicitante', qtd: r.pend, texto: 'solicitação(ões) sua(s) ainda em aberto' });
    }
    return out;
  },

  router(r, ctx) {
    const { db, requireRole, notify, files, auditoresDoLider } = ctx;
    const cen = requireRole('central');
    const sol = requireRole('solicitante');

    /** Hierarquia (Administração › Hierarquia): ids de contratacao_banco que o líder logado pode escolher.
     * null = sem filtro (Central/RH, ou líder ainda sem vínculo cadastrado — não quebra o uso enquanto
     * a hierarquia não foi toda cadastrada). Dentro de uma transação, passe o "t" (nunca o "db"). */
    const idsVisiveis = (req, t = db) => (['central', 'ambos'].includes(req.moduleRole) ? null : auditoresDoLider(req.user.id, t));

    function erro(res, err) {
      if (err instanceof RuleError) return res.status(err.status).json({ error: err.message });
      console.error('[adiantamento]', err);
      if (!res.headersSent) res.status(500).json({ error: 'Erro interno' });
    }
    /** Rota de leitura: fn(req, res) devolve o JSON. */
    const ler = (fn) => async (req, res) => { try { const out = await fn(req, res); if (!res.headersSent) res.json(out ?? { ok: true }); } catch (e) { erro(res, e); } };
    /** Rota de gravação: fn(req, t) roda inteira numa transação; qualquer erro desfaz tudo. */
    const h = (fn) => async (req, res) => { try { const out = await db.tx((t) => fn(req, t)); res.json(out ?? { ok: true }); } catch (e) { erro(res, e); } };

    const VIEW = `SELECT s.*, b.nome, b.cpf, b.email, b.telefone, a.nome AS auditor_nome
      FROM adiantamento_solicitacoes s JOIN contratacao_banco b ON b.id = s.banco_id LEFT JOIN contratacao_banco a ON a.id = s.auditor_id`;
    const comTotal = (s) => ({ ...s, total: totalDe(s) });
    /** CPF, e-mail e telefone saem na resposta só para o RH (central/ambos); no servidor continuam disponíveis. */
    const paraResposta = (s, req) => {
      if (['central', 'ambos'].includes(req.moduleRole)) return comTotal(s);
      const { cpf, email, telefone, ...resto } = s;
      return comTotal(resto);
    };

    /** Garante que toda pessoa recém-anexada numa vaga (sem NENHUM adiantamento ainda) ganhe a 1ª solicitação (RH). */
    async function sincronizar(t) {
      const cfg = await config(t);
      const novos = await t.all(`SELECT x.id AS anexo_id, x.banco_id, x.data_vinc FROM contratacao_anexos x
        WHERE NOT EXISTS (SELECT 1 FROM adiantamento_solicitacoes s WHERE s.banco_id = x.banco_id)`);
      for (const n of novos) {
        const inicio = n.data_vinc;
        const fim = proximoSabado(inicio);
        const dias = diasEntre(inicio, fim);
        const auxilio = Math.round(dias * cfg.valor_diaria * 100) / 100;
        const { id } = await t.get(`INSERT INTO adiantamento_solicitacoes
            (banco_id, anexo_id, origem, inicio, fim, dias, valor_diaria, auxilio_diario, lavanderia, telefonia, vale_alimentacao)
          VALUES (?, ?, 'rh', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        n.banco_id, n.anexo_id, inicio, fim, dias, cfg.valor_diaria, auxilio, cfg.lavanderia, cfg.telefonia, cfg.vale_alimentacao);
        await t.run('UPDATE adiantamento_solicitacoes SET codigo = ? WHERE id = ?', codigo(id), id);
        await log(t, id, null, 'Criada automaticamente', 'pessoa anexada em vaga na Contratação');
      }
    }

    /** Próximo período (Domingo→Sábado) de uma pessoa, encadeado a partir do fim da última solicitação dela
     * (de qualquer origem) — nunca a partir de uma data escolhida pelo líder, para não sobrepor períodos já
     * existentes. Se ela tiver um pedido de demissão pendente com último dia definido, o período para nele. */
    async function proximoPeriodo(t, bancoId) {
      const ultima = await t.get('SELECT fim FROM adiantamento_solicitacoes WHERE banco_id = ? ORDER BY fim DESC LIMIT 1', bancoId);
      if (!ultima) throw new RuleError('Essa pessoa ainda não teve a 1ª solicitação aprovada pelo RH.');
      const inicio = domingoDaSemana(addDias(ultima.fim, 1));
      let fim = proximoSabado(inicio);
      const demissao = await t.get(`SELECT ultimo_dia FROM contratacao_demissoes
        WHERE banco_id = ? AND status = 'pendente' AND ultimo_dia IS NOT NULL ORDER BY id DESC LIMIT 1`, bancoId);
      if (demissao?.ultimo_dia) {
        if (demissao.ultimo_dia < inicio) throw new RuleError('Essa pessoa já está com o período coberto até o último dia de trabalho dela.');
        if (demissao.ultimo_dia < fim) fim = demissao.ultimo_dia;
      }
      return { inicio, fim };
    }

    async function getSolic(t, id) {
      const s = await t.get(`${VIEW} WHERE s.id = ?`, Number(id) || 0);
      if (!s) throw new RuleError('Solicitação não encontrada.', 404);
      return s;
    }
    /** RH (central/ambos) mexe em qualquer uma; o líder só nas que ele mesmo criou. */
    function podeMexer(s, req) {
      if (['central', 'ambos'].includes(req.moduleRole)) return true;
      return s.origem === 'lider' && s.criado_por === req.user.id;
    }
    function exigirDono(s, req) {
      if (!podeMexer(s, req)) throw new RuleError('Você não pode alterar esta solicitação.', 403);
    }

    // ============================================================ leitura e edição (usadas pelos dois papéis)
    r.get('/auditores', sol, ler(async (req) => {
      const visiveis = await idsVisiveis(req);
      const filtro = visiveis === null ? '' : ` AND id IN (${ids(visiveis)})`;
      return db.all(`SELECT id, nome, email FROM contratacao_banco WHERE funcao = 'Auditor' AND demitido = FALSE${filtro} ORDER BY nome`);
    }));

    /** Pessoas que já passaram pela 1ª solicitação (aprovada pelo RH) — só essas aceitam a 2ª em diante.
     * Para o líder, só as da sua hierarquia (ver idsVisiveis). */
    r.get('/pessoas', sol, ler(async (req) => {
      const visiveis = await idsVisiveis(req);
      const filtro = visiveis === null ? '' : ` AND b.id IN (${ids(visiveis)})`;
      return db.all(`SELECT DISTINCT b.id, b.nome FROM contratacao_banco b
        JOIN adiantamento_solicitacoes s ON s.banco_id = b.id
        WHERE b.demitido = FALSE AND s.status = 'aprovado'${filtro} ORDER BY b.nome`);
    }));

    function lerCampos(b) {
      const out = {};
      if ('inicio' in b) { if (!isDate(b.inicio)) throw new RuleError('Data de início inválida.'); out.inicio = b.inicio; }
      if ('fim' in b) { if (!isDate(b.fim)) throw new RuleError('Data de fim inválida.'); out.fim = b.fim; }
      for (const k of ['auxilio_diario', 'lavanderia', 'telefonia', 'vale_alimentacao']) {
        if (k in b) { const v = parseValor(b[k]); if (v === null || v < 0) throw new RuleError(`Valor inválido em ${k}.`); out[k] = v; }
      }
      return out;
    }

    // ============================================================ SOLICITANTE (líder) — 2ª solicitação em diante
    r.get('/meus', sol, ler(async (req) => (await db.all(`${VIEW} WHERE s.criado_por = ? ORDER BY s.id DESC`, req.user.id)).map((s) => paraResposta(s, req))));

    /** Período que a próxima solicitação dessa pessoa vai ter (só para mostrar na tela antes de criar). */
    r.get('/proximo/:bancoId', sol, ler(async (req) => {
      const bancoId = Number(req.params.bancoId) || 0;
      const visiveis = await idsVisiveis(req);
      if (visiveis !== null && !visiveis.includes(bancoId)) throw new RuleError('Essa pessoa não está na sua hierarquia.');
      return proximoPeriodo(db, bancoId);
    }));

    r.post('/meus', sol, h(async (req, t) => {
      const b = req.body || {};
      const bancoId = Number(b.banco_id) || 0;
      const auditorId = Number(b.auditor_id) || 0;
      const pessoa = await t.get(`SELECT b.id, b.nome, b.email FROM contratacao_banco b
        JOIN adiantamento_solicitacoes s ON s.banco_id = b.id
        WHERE b.id = ? AND b.demitido = FALSE AND s.status = 'aprovado' LIMIT 1`, bancoId);
      if (!pessoa) throw new RuleError('Essa pessoa ainda não teve a 1ª solicitação aprovada pelo RH.');
      const auditor = await t.get("SELECT id, nome FROM contratacao_banco WHERE id = ? AND funcao = 'Auditor'", auditorId);
      if (!auditor) throw new RuleError('Escolha um auditor válido.');
      // Mesma hierarquia do líder que vale nas listas /pessoas e /auditores: confere de novo aqui porque
      // a lista é só a tela — sem isso, um líder poderia escolher qualquer pessoa chamando a API direto.
      const visiveis = await idsVisiveis(req, t);
      if (visiveis !== null && (!visiveis.includes(pessoa.id) || !visiveis.includes(auditor.id))) {
        throw new RuleError('Essa pessoa ou esse auditor não estão na sua hierarquia.');
      }
      // O período NUNCA vem do corpo da requisição: é sempre a próxima semana Domingo→Sábado, encadeada a
      // partir do fim da última solicitação dela — é o que impede sobreposição/duplicação de período.
      const { inicio, fim } = await proximoPeriodo(t, pessoa.id);
      const existente = await t.get('SELECT 1 FROM adiantamento_solicitacoes WHERE banco_id = ? AND inicio = ?', pessoa.id, inicio);
      if (existente) throw new RuleError('Já existe uma solicitação para esse período. Atualize a tela e tente de novo.');
      const cfg = await config(t);
      const dias = diasEntre(inicio, fim);
      const auxilio = Math.round(dias * cfg.valor_diaria * 100) / 100;
      const { id } = await t.get(`INSERT INTO adiantamento_solicitacoes
          (banco_id, auditor_id, origem, criado_por, criado_por_nome, inicio, fim, dias, valor_diaria, auxilio_diario, lavanderia, telefonia, vale_alimentacao)
        VALUES (?, ?, 'lider', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      pessoa.id, auditor.id, req.user.id, req.user.name, inicio, fim, dias, cfg.valor_diaria, auxilio, cfg.lavanderia, cfg.telefonia, cfg.vale_alimentacao);
      await t.run('UPDATE adiantamento_solicitacoes SET codigo = ? WHERE id = ?', codigo(id), id);
      await log(t, id, req.user, 'Solicitação criada pelo líder', `auditor: ${auditor.nome}`);
      return paraResposta(await getSolic(t, id), req);
    }));

    // ============================================================ CENTRAL (RH)
    r.get('/central', cen, ler(async (req) => {
      await db.tx((t) => sincronizar(t));
      const st = String(req.query.status || '');
      const where = st && ['em_aberto', 'aprovado', 'nao_aprovado'].includes(st) ? ' WHERE s.status = ?' : '';
      const rows = st && where ? await db.all(`${VIEW}${where} ORDER BY s.id DESC`, st) : await db.all(`${VIEW} ORDER BY s.id DESC`);
      return rows.map(comTotal);
    }));

    r.get('/central/config', cen, ler(async () => config(db)));

    r.put('/central/config', cen, h(async (req, t) => {
      const b = req.body || {};
      for (const k of ['valor_diaria', 'lavanderia', 'telefonia', 'vale_alimentacao']) {
        if (k in b) {
          const v = parseValor(b[k]);
          if (v === null || v < 0) throw new RuleError(`Valor inválido para ${k}.`);
          await t.run('UPDATE adiantamento_config SET valor = ? WHERE chave = ?', String(v), k);
        }
      }
      return config(t);
    }));

    r.post('/central/:id/pagar', cen, h(async (req, t) => {
      const s = await getSolic(t, req.params.id);
      if (s.status !== 'aprovado') throw new RuleError('Só dá para pagar solicitação aprovada.');
      if (s.pago_em) throw new RuleError('Já foi marcada como paga.');
      await t.run('UPDATE adiantamento_solicitacoes SET pago_em = now(), pago_por = ?, updated_at = now() WHERE id = ?', req.user.id, s.id);
      await log(t, s.id, req.user, 'Pagamento registrado', brMoney(totalDe(s)));
      return comTotal(await getSolic(t, s.id));
    }));

    r.post('/central/:id/despagar', cen, h(async (req, t) => {
      const s = await getSolic(t, req.params.id);
      if (!s.pago_em) throw new RuleError('Esta solicitação ainda não foi paga.');
      await t.run('UPDATE adiantamento_solicitacoes SET pago_em = NULL, pago_por = NULL, updated_at = now() WHERE id = ?', s.id);
      await log(t, s.id, req.user, 'Pagamento desfeito');
      return comTotal(await getSolic(t, s.id));
    }));

    // Exportação em Excel, no formato usado para recarregar o Vale Alimentação em lote (ex.: iFood Benefícios)
    r.get('/central/exportar', cen, ler(async (req, res) => {
      const st = String(req.query.status || 'aprovado');
      const where = ['em_aberto', 'aprovado', 'nao_aprovado'].includes(st) ? ' WHERE s.status = ?' : '';
      const rows = where ? await db.all(`${VIEW}${where} ORDER BY s.id`, st) : await db.all(`${VIEW} ORDER BY s.id`);
      const linhas = rows.map((s) => [s.codigo, s.cpf, s.nome, brDate(s.inicio), brDate(s.fim), s.dias, s.auxilio_diario, s.lavanderia, s.telefonia, s.vale_alimentacao, totalDe(s), s.pago_em ? 'Pago' : 'Não pago']);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="adiantamento-${st}.xlsx"`);
      res.send(files.xlsx([
        { name: 'Adiantamento', columns: [
          { label: 'Código', width: 12 }, { label: 'CPF', width: 16 }, { label: 'Nome', width: 30 },
          { label: 'Início', width: 12 }, { label: 'Fim', width: 12 }, { label: 'Diárias', width: 10 },
          { label: 'Auxílio diário', width: 14, type: 'money' }, { label: 'Lavanderia', width: 12, type: 'money' },
          { label: 'Telefonia', width: 12, type: 'money' }, { label: 'Vale Alimentação', width: 16, type: 'money' },
          { label: 'Total', width: 14, type: 'money' }, { label: 'Pagamento', width: 12 },
        ], rows: linhas },
      ]));
    }));

    // ============================================================ ação por id (central ou o líder dono) — por último: é o "catch-all" das rotas acima
    r.get('/:id', ler(async (req) => {
      const s = await getSolic(db, req.params.id);
      if (!podeMexer(s, req) && !['central', 'ambos'].includes(req.moduleRole)) throw new RuleError('Solicitação não encontrada.', 404);
      return paraResposta(s, req);
    }));

    r.patch('/:id', h(async (req, t) => {
      const s = await getSolic(t, req.params.id);
      exigirDono(s, req);
      if (s.status !== 'em_aberto') throw new RuleError('Só dá para editar enquanto está em aberto.');
      const b = req.body || {};
      // O período é calculado sozinho (ver proximoPeriodo); só o RH (Central) pode corrigi-lo manualmente.
      if (('inicio' in b || 'fim' in b) && !['central', 'ambos'].includes(req.moduleRole)) {
        throw new RuleError('O período é definido automaticamente. Peça ao RH para ajustar, se for o caso.');
      }
      const c = lerCampos(b);
      const inicio = c.inicio || s.inicio;
      const fim = c.fim || s.fim;
      if (fim < inicio) throw new RuleError('A data final é antes da inicial.');
      if (c.inicio || c.fim) {
        c.dias = diasEntre(inicio, fim);
        if (!('auxilio_diario' in c)) c.auxilio_diario = Math.round(c.dias * s.valor_diaria * 100) / 100;
      }
      const keys = Object.keys(c);
      if (keys.length) {
        await t.run(`UPDATE adiantamento_solicitacoes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = now() WHERE id = ?`, ...keys.map((k) => c[k]), s.id);
        await log(t, s.id, req.user, 'Valores alterados', keys.map((k) => `${k}: ${c[k]}`).join(' · '));
      }
      return paraResposta(await getSolic(t, s.id), req);
    }));

    r.post('/:id/aprovar', h(async (req, t) => {
      const s = await getSolic(t, req.params.id);
      exigirDono(s, req);
      if (s.status !== 'em_aberto') throw new RuleError('Esta solicitação já foi decidida.');
      if (!(totalDe(s) >= 0)) throw new RuleError('Confira os valores antes de aprovar.');
      await t.run("UPDATE adiantamento_solicitacoes SET status = 'aprovado', aprovado_por = ?, aprovado_em = now(), updated_at = now() WHERE id = ?", req.user.id, s.id);
      await log(t, s.id, req.user, 'Aprovada', brMoney(totalDe(s)));
      if (s.email) await notify(s.email, `QIMA Adiantamento · ${s.codigo} aprovado`,
        `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px">Seu adiantamento <b>${s.codigo}</b> (${brDate(s.inicio)} a ${brDate(s.fim)}) foi aprovado: <b>${brMoney(totalDe(s))}</b>.</div>`, t);
      return paraResposta(await getSolic(t, s.id), req);
    }));

    r.post('/:id/desconsiderar', h(async (req, t) => {
      const s = await getSolic(t, req.params.id);
      exigirDono(s, req);
      if (s.status !== 'em_aberto') throw new RuleError('Esta solicitação já foi decidida.');
      const motivo = String(req.body?.motivo || '').trim() || null;
      await t.run("UPDATE adiantamento_solicitacoes SET status = 'nao_aprovado', motivo_recusa = ?, aprovado_por = ?, aprovado_em = now(), updated_at = now() WHERE id = ?",
        motivo, req.user.id, s.id);
      await log(t, s.id, req.user, 'Desconsiderada', motivo || '');
      return paraResposta(await getSolic(t, s.id), req);
    }));
  },
};
