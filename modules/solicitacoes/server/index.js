// Backend do sistema Solicitações (Central Harvest): o solicitante manda dados ou planilhas,
// a central lança em outro sistema e as duas partes conversam no pedido quando algo dá errado.
//
// Banco: Postgres (assíncrono). Dentro de uma transação (rotas com "h") use sempre o "t".
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import migrations from './migrations.js';
import relatorio from './relatorio.js';
import {
  RuleError, isDate, hoje, txt, esc, codigoPedido, TIPOS, SUBTIPOS, STATUS, EDITAVEIS, tipoLabel, precisaAnexo, lerLinhas, fmtDoc, planilhaQima,
  relatorioQima, textoRelatorio, linhaDoQima, QIMA_COLUNAS,
  baseDaPlanilha, lerCsvTabela, conferirAcumulado, fraseVermelho, fraseAlerta, chavePdr, CAMPOS_ACUM, BASE_MAX_LINHAS,
} from './regras.js';

const vaiParaQima = (tipo, subtipo) => tipo === 'acumulado' && subtipo === 'insercao';

// Só planilha Excel. Sem .xlsm (Excel com macro) nem .csv (texto que o Excel executa como fórmula).
const EXT = { '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel' };
const MAX_UPLOAD = 20 * 1024 * 1024;

// Pedido com os números do card numa consulta só (sem uma consulta por pedido).
const PEDIDOS = `
  SELECT p.*,
    (SELECT COUNT(*) FROM solicitacoes_linhas l WHERE l.pedido_id = p.id) AS linhas_qtd,
    (SELECT COUNT(*) FROM solicitacoes_mensagens m WHERE m.pedido_id = p.id AND m.papel = 'central' AND NOT m.lida) AS msgs_central,
    (SELECT COUNT(*) FROM solicitacoes_mensagens m WHERE m.pedido_id = p.id AND m.papel = 'solicitante' AND NOT m.lida) AS msgs_solicitante,
    (SELECT json_build_object('id', a.id, 'nome', a.nome, 'tamanho', a.tamanho) FROM solicitacoes_arquivos a
      WHERE a.pedido_id = p.id AND a.ativo ORDER BY a.id DESC LIMIT 1) AS anexo
  FROM solicitacoes_pedidos p`;
const resumo = (p) => ({ ...p, anexo: typeof p.anexo === 'string' ? JSON.parse(p.anexo) : p.anexo || null, tipo_label: tipoLabel(p), status_label: STATUS[p.status] });

export default {
  banco: 'postgres',
  migrations,
  relatorio,

  async summary({ db, user, isCentral }) {
    if (isCentral) {
      const r = await db.get(`SELECT COUNT(*) FILTER (WHERE status = 'pendente') AS p, COUNT(*) FILTER (WHERE status = 'analise') AS a,
        COUNT(*) FILTER (WHERE status = 'correcao') AS c FROM solicitacoes_pedidos WHERE status IN ('pendente','analise','correcao')`);
      return `${r.p} pendente(s) · ${r.a} em análise${r.c ? ` · ${r.c} aguardando correção` : ''}`;
    }
    const r = await db.get(`SELECT COUNT(*) FILTER (WHERE status IN ('pendente','analise')) AS a, COUNT(*) FILTER (WHERE status = 'correcao') AS c
      FROM solicitacoes_pedidos WHERE solicitante_id = ? AND status IN ('pendente','analise','correcao')`, user.id);
    return `${r.a} em andamento${r.c ? ` · ${r.c} para corrigir` : ''}`;
  },

  async notificacoes({ db, user, isCentral, isSolicitante }) {
    const out = [];
    if (isCentral) {
      const r = await db.get(`SELECT
        (SELECT COUNT(*) FROM solicitacoes_pedidos WHERE status = 'pendente') AS pendentes,
        (SELECT COUNT(DISTINCT m.pedido_id) FROM solicitacoes_mensagens m JOIN solicitacoes_pedidos p ON p.id = m.pedido_id
          WHERE m.papel = 'solicitante' AND NOT m.lida AND p.status <> 'cancelado') AS msgs,
        (SELECT COUNT(*) FROM solicitacoes_pedidos WHERE qima_status = 'aguardando' AND status IN ('pendente','analise')) AS qima`);
      out.push({ central: true, qtd: r.pendentes, texto: 'solicitação(ões) pendente(s)' });
      out.push({ central: true, qtd: r.msgs, texto: 'solicitação(ões) com mensagem nova do solicitante' });
      out.push({ central: true, qtd: r.qima, texto: 'planilha(s) aguardando importação no QIMA One' });
    }
    if (isSolicitante) {
      const r = await db.get(`SELECT
        (SELECT COUNT(*) FROM solicitacoes_pedidos WHERE solicitante_id = ? AND status = 'correcao') AS correcao,
        (SELECT COUNT(DISTINCT m.pedido_id) FROM solicitacoes_mensagens m JOIN solicitacoes_pedidos p ON p.id = m.pedido_id
          WHERE p.solicitante_id = ? AND m.papel = 'central' AND NOT m.lida) AS msgs`, user.id, user.id);
      out.push({ link: 'solicitante', qtd: r.correcao, texto: 'solicitação(ões) devolvida(s) para correção' });
      out.push({ link: 'solicitante', qtd: r.msgs, texto: 'solicitação(ões) com mensagem nova da central' });
    }
    return out;
  },

  router(r, ctx) {
    const { db, requireRole, notify, usuariosComPerfil, arquivos, files, limitar } = ctx;
    const sol = requireRole('solicitante');
    const cen = requireRole('central');
    const isCentral = (req) => ['central', 'ambos'].includes(req.moduleRole);

    function erro(res, err) {
      if (err instanceof RuleError) return res.status(err.status).json({ error: err.message, ...err.extra });
      console.error('[solicitacoes]', err);
      if (!res.headersSent) res.status(500).json({ error: 'Erro interno' });
    }
    /** Rota de leitura: fn(req, res) devolve o JSON. */
    const ler = (fn) => async (req, res) => {
      try { const out = await fn(req, res); if (!res.headersSent) res.json(out ?? { ok: true }); } catch (e) { erro(res, e); }
    };
    /** Rota de gravação: fn(req, t) roda inteira numa transação; qualquer erro desfaz tudo. */
    const h = (fn) => async (req, res) => {
      try { const out = await db.tx((t) => fn(req, t)); res.json(out ?? { ok: true }); } catch (e) { erro(res, e); }
    };

    // ------------------------------------------------------------ planilha do Acumulado · Inserção → CSV do QIMA One
    /** Lê a planilha (.xlsx) guardada e confere no modelo do QIMA One. Fora de transação (o arquivo vem do Storage). */
    async function lerPlanilhaQima(arq, periodo) {
      if (!/\.xlsx$/i.test(arq.nome)) throw new RuleError('No Acumulado · Inserção, envie a planilha em .xlsx, no modelo do QIMA One.');
      let tabela;
      try { tabela = files.lerXlsx(await arquivos.ler(arq.arquivo)); } catch (e) {
        if (e instanceof files.ErroPlanilha) throw new RuleError(e.message);
        throw e;
      }
      return planilhaQima(tabela, periodo);
    }
    /**
     * No envio/edição do Acumulado · Inserção com planilha nova: confere ANTES de gravar. Erro por linha bloqueia;
     * aviso (linha repetida, data fora do período) pede confirmação (409), como as linhas da Correção.
     */
    async function conferirPlanilhaNova(req, { tipo, subtipo }) {
      const b = req.body || {};
      if (vaiParaQima(tipo, subtipo) && Array.isArray(b.linhas_qima)) return planilhaDaTabela(req);
      if (!vaiParaQima(tipo, subtipo) || !b.arquivo_id) return null;
      const arq = await db.get('SELECT nome, arquivo, dono_id, pedido_id FROM solicitacoes_arquivos WHERE id = ?', Number(b.arquivo_id) || 0);
      if (!arq || arq.dono_id !== req.user.id || arq.pedido_id) throw new RuleError('Planilha inválida. Anexe de novo.');
      const r = await lerPlanilhaQima(arq, { inicial: isDate(b.data_inicial) ? b.data_inicial : null, final: isDate(b.data_final) ? b.data_final : null });
      if (r.erros.length) {
        throw new RuleError(`A planilha tem problemas: ${r.erros.slice(0, 8).join(' ')}${r.erros.length > 8 ? ` (+${r.erros.length - 8} linha(s))` : ''}`);
      }
      if (r.avisos.length && !b.confirmar) throw new RuleError(`Aviso: ${r.avisos.join(' ')}`, 409, { avisos: r.avisos });
      return { linhas: r.linhas.length };
    }
    /**
     * Linhas da tabela da tela (vindas do Excel e talvez corrigidas ali): confere como uma planilha e, se passar,
     * grava uma planilha .xlsx nova com elas. É essa planilha que vai para o QIMA One e que a Central baixa.
     */
    async function planilhaDaTabela(req) {
      const b = req.body;
      if (b.linhas_qima.length > 20_000) throw new RuleError('No máximo 20.000 linhas por solicitação.');
      const cel = (v, n = 200) => (typeof v === 'number' && Number.isFinite(v) ? v : String(v ?? '').slice(0, n));
      const tabela = [QIMA_COLUNAS, ...b.linhas_qima.map((l) => (Array.isArray(l) ? l : []).slice(0, 8).map((v, i) => cel(v, i === 3 ? 200 : 120)))];
      const r = planilhaQima(tabela, { inicial: isDate(b.data_inicial) ? b.data_inicial : null, final: isDate(b.data_final) ? b.data_final : null });
      // a planilha conta o título como linha 1; na tabela da tela a 1ª linha de dados é a 1
      const daTela = (t) => t.replace(/\b([Ll]inhas? )(\d+)(?: e (\d+))?/g, (_m, p, a, c) => `${p}${a - 1}${c ? ` e ${c - 1}` : ''}`);
      r.erros = r.erros.map(daTela); r.avisos = r.avisos.map(daTela);
      if (r.erros.length) {
        throw new RuleError(`A tabela tem problemas: ${r.erros.slice(0, 8).join(' ')}${r.erros.length > 8 ? ` (+${r.erros.length - 8} linha(s))` : ''}`);
      }
      if (r.avisos.length && !b.confirmar) throw new RuleError(`Aviso: ${r.avisos.join(' ')}`, 409, { avisos: r.avisos });
      // vermelho (data futura / ano anterior / fora da sequência da base) não vai; fora da base ou alerta só vai com justificativa
      const daTabela = r.linhas.map((x) => ({ i: x.n - 2, data: x.data, doc: x.doc, cidade: x.cidade, positive: x.positive, declared: x.declared, negative: x.negative, participant: x.participant }));
      const temBase = !!(await ultimaCarga());
      const conf = conferirAcumulado(daTabela, temBase ? await baseDosDocs(daTabela.map((x) => x.doc)) : new Map(), { comBase: temBase });
      const vermelhas = daTabela.map((l, k) => (conf[k].vermelho ? fraseVermelho(conf[k], l) : null)).filter(Boolean);
      if (vermelhas.length) {
        throw new RuleError(`${vermelhas.length} linha(s) em vermelho: corrija ou tire da tabela. ${vermelhas.slice(0, 5).join(' ')}${vermelhas.length > 5 ? ` (+${vermelhas.length - 5})` : ''}`, 400, { vermelho: true, linhas: vermelhas.slice(0, 20) });
      }
      const menores = daTabela.map((l, k) => (conf[k].alerta ? fraseAlerta(conf[k], l) : null)).filter(Boolean);
      const justificativa = menores.length ? txt(b.justificativa, 2000) : null;
      if (menores.length && !justificativa) {
        throw new RuleError(`${menores.length} linha(s) fora da base ou com alerta: escreva uma observação. ${menores.slice(0, 5).join(' ')}${menores.length > 5 ? ` (+${menores.length - 5})` : ''}`, 409, { menor: true, alerta: true, linhas: menores.slice(0, 20) });
      }
      const buf = files.xlsx([{ name: 'Acumulado', columns: QIMA_COLUNAS.map((label, i) => ({ label, width: [14, 20, 18, 40, 14, 14, 14, 14][i], ...(i === 0 ? { type: 'date' } : {}) })),
        rows: r.linhas.map((x) => [x.data, fmtDoc(x.doc), x.cidade, x.nome || '', x.positive, x.declared, x.negative, x.participant]) }]);
      let nome = path.basename(String(b.planilha_nome || 'acumulado.xlsx')).replace(/.[^.]*$/, '').slice(0, 150) || 'acumulado';
      nome = `${nome}.xlsx`;
      const arquivo = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.xlsx`;
      await arquivos.salvar(arquivo, buf, EXT['.xlsx']);
      const x = await db.get('INSERT INTO solicitacoes_arquivos (dono_id, nome, arquivo, mime, tamanho) VALUES (?, ?, ?, ?, ?) RETURNING id', req.user.id, nome, arquivo, EXT['.xlsx'], buf.length);
      b.arquivo_id = x.id;
      return { linhas: r.linhas.length, justificativa, menores: menores.length };
    }
    /** Base de acumulados dos CNPJ/CPF pedidos: Map chavePdr → [{ data, positive, … }] em ordem de data. */
    async function baseDosDocs(docs) {
      const unicos = [...new Set(docs)].filter(Boolean);
      const mapa = new Map();
      for (let k = 0; k < unicos.length; k += 500) {
        const lote = unicos.slice(k, k + 500);
        const ls = await db.all(`SELECT doc, cidade_n, cidade, data, positive, declared, negative, participant FROM solicitacoes_acum_base
          WHERE doc IN (${lote.map(() => '?').join(', ')}) ORDER BY data`, ...lote);
        for (const x of ls) { const ch = `${x.doc}|${x.cidade_n}`; if (!mapa.has(ch)) mapa.set(ch, []); mapa.get(ch).push({ ...x, data: String(x.data).slice(0, 10) }); }
      }
      return mapa;
    }
    const ultimaCarga = () => db.get('SELECT arquivo, linhas, pdrs, ignoradas, por_nome, created_at FROM solicitacoes_acum_cargas ORDER BY id DESC LIMIT 1');

    /** Rota de gravação com uma conferência antes (fora da transação): pre(req) → fn(req, t, resultadoDoPre). */
    const hp = (pre, fn) => async (req, res) => {
      try { const p = await pre(req); const out = await db.tx((t) => fn(req, t, p)); res.json(out ?? { ok: true }); } catch (e) { erro(res, e); }
    };

    // ------------------------------------------------------------ e-mails (caixa de saída)
    const mail = (corpo) => `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6">${corpo}</div>`;
    const paraCentral = async (t, p, assunto, corpo) => {
      // se alguém da central já pegou o pedido, avisa só essa pessoa
      const central = await usuariosComPerfil('central', t);
      const alvo = p.responsavel_id ? central.filter((u) => u.id === p.responsavel_id) : central;
      for (const u of (alvo.length ? alvo : central)) await notify(u.email, `QIMA Solicitações · ${assunto}`, mail(corpo), t);
    };
    const paraSolicitante = (t, p, assunto, corpo) => notify(p.solicitante_email, `QIMA Solicitações · ${assunto}`, mail(corpo), t);

    // ------------------------------------------------------------ leitura
    const getPedido = async (t, id) => {
      const p = await t.get(`${PEDIDOS} WHERE p.id = ?`, Number(id) || 0);
      if (!p) throw new RuleError('Solicitação não encontrada', 404);
      return resumo(p);
    };
    const mensagens = (t, pid) => t.all('SELECT id, pedido_id, papel, autor_id, autor_nome, texto, lida, created_at FROM solicitacoes_mensagens WHERE pedido_id = ? ORDER BY id', pid);
    const completo = async (t, p) => ({
      ...p,
      linhas: (await t.all('SELECT id, ordem, cod_visita, documento, data, negativa, declarada, positiva, participante FROM solicitacoes_linhas WHERE pedido_id = ? ORDER BY ordem', p.id))
        .map((l) => ({ ...l, documento_fmt: fmtDoc(l.documento) })),
      arquivos: await t.all('SELECT id, nome, tamanho, ativo, created_at FROM solicitacoes_arquivos WHERE pedido_id = ? ORDER BY id DESC', p.id),
      mensagens: await mensagens(t, p.id),
    });
    const podeVer = (req, p) => isCentral(req) || p.solicitante_id === req.user.id;
    const msg = (t, pid, papel, user, texto) => t.run('INSERT INTO solicitacoes_mensagens (pedido_id, papel, autor_id, autor_nome, texto, lida) VALUES (?, ?, ?, ?, ?, ?)',
      pid, papel, user?.id ?? null, user?.name ?? 'Sistema', texto, papel === 'sistema');
    /** Quem abre o pedido marca como lidas as mensagens do outro lado. Devolve o lado de quem abriu. */
    const marcarLidas = async (t, req, p) => {
      const lado = req.query.lado === 'central' && isCentral(req) ? 'central' : 'solicitante';
      if (lado === 'central' || p.solicitante_id === req.user.id) {
        await t.run('UPDATE solicitacoes_mensagens SET lida = TRUE WHERE pedido_id = ? AND papel = ? AND NOT lida', p.id, lado === 'central' ? 'solicitante' : 'central');
      }
    };
    const projetosAtivos = async (t) => (await t.all('SELECT nome FROM solicitacoes_projetos WHERE ativo ORDER BY id')).map((x) => x.nome);

    r.get('/config', ler(async () => ({ projetos: await projetosAtivos(db), tipos: TIPOS, subtipos: SUBTIPOS, status: STATUS })));

    // ------------------------------------------------------------ planilhas
    // TODO(migração): os arquivos ainda ficam em disco local; passam para o Supabase Storage na etapa de arquivos.
    r.post('/arquivos', sol, limitar({ nome: 'planilha', max: 30, porDia: 100 }), express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
      let arquivo = null;
      try {
        const nome = path.basename(String(req.query.nome || '')).slice(0, 200);
        const ext = path.extname(nome).toLowerCase();
        if (!EXT[ext]) throw new RuleError('Envie uma planilha Excel (.xlsx ou .xls).');
        if (!req.body?.length) throw new RuleError('Arquivo vazio.');
        { const ruim = arquivos.conferir(req.body, EXT[ext]); if (ruim) throw new RuleError(ruim); } // conteúdo real e sem macro
        arquivo = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
        await arquivos.salvar(arquivo, req.body, EXT[ext]);
        const x = await db.get('INSERT INTO solicitacoes_arquivos (dono_id, nome, arquivo, mime, tamanho) VALUES (?, ?, ?, ?, ?) RETURNING id', req.user.id, nome, arquivo, EXT[ext], req.body.length);
        res.status(201).json({ id: x.id, nome, tamanho: req.body.length });
      } catch (e) {
        if (arquivo) arquivos.apagar(arquivo);
        erro(res, e);
      }
    });

    // ------------------------------------------------------------ base de acumulados
    r.get('/central/base', cen, ler(async () => ({ carga: await ultimaCarga() || null })));
    r.post('/central/base', cen, limitar({ nome: 'base', max: 10, porDia: 40 }), express.raw({ type: () => true, limit: 60 * 1024 * 1024 }), async (req, res) => {
      try {
        const nome = path.basename(String(req.query.nome || '')).slice(0, 200);
        const ext = path.extname(nome).toLowerCase();
        if (!['.xlsx', '.csv'].includes(ext)) throw new RuleError('Envie a exportação dos Dados acumulados em .xlsx ou .csv.');
        if (!req.body?.length) throw new RuleError('Arquivo vazio.');
        let tabela;
        if (ext === '.xlsx') {
          const ruim = arquivos.conferir(req.body, EXT['.xlsx']);
          if (ruim) throw new RuleError(ruim);
          try { tabela = files.lerXlsx(req.body, { maxLinhas: BASE_MAX_LINHAS + 10 }); } catch (e) { if (e instanceof files.ErroPlanilha) throw new RuleError(e.message); throw e; }
        } else tabela = lerCsvTabela(req.body);
        const b = baseDaPlanilha(tabela);
        await db.tx(async (t) => {
          await t.run('DELETE FROM solicitacoes_acum_base');
          for (let k = 0; k < b.linhas.length; k += 1000) {
            const lote = b.linhas.slice(k, k + 1000);
            await t.run(`INSERT INTO solicitacoes_acum_base (doc, cidade_n, cidade, nome, data, status, positive, declared, negative, participant)
              VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
            ...lote.flatMap((x) => [x.doc, chavePdr(x.doc, x.cidade).split('|')[1], x.cidade, x.nome, x.data, x.status || null, x.positive, x.declared, x.negative, x.participant]));
          }
          await t.run('INSERT INTO solicitacoes_acum_cargas (arquivo, linhas, pdrs, ignoradas, por_id, por_nome) VALUES (?, ?, ?, ?, ?, ?)', nome, b.linhas.length, b.pdrs, b.ignoradas, req.user.id, req.user.name);
        });
        res.json({ carga: await ultimaCarga(), exemplos_ignoradas: b.exemplos });
      } catch (e) { erro(res, e); }
    });
    // PDRs de um CNPJ/CPF na base (cidade e nome), para a tabela preencher sozinha
    r.post('/acumulado/pdrs', sol, limitar({ nome: 'pdrs-lote', max: 60, porDia: 2000 }), ler(async (req) => {
      const docs = [...new Set((Array.isArray(req.body?.docs) ? req.body.docs : []).slice(0, 200).map((d) => String(d ?? '').replace(/\D/g, '').slice(0, 14)))]
        .filter((d) => d.length === 11 || d.length === 14);
      const porDoc = Object.fromEntries(docs.map((d) => [d, []]));
      if (docs.length) {
        const ls = await db.all(`SELECT DISTINCT ON (doc, cidade_n) doc, cidade, nome, data FROM solicitacoes_acum_base
          WHERE doc IN (${docs.map(() => '?').join(', ')}) ORDER BY doc, cidade_n, data DESC`, ...docs);
        for (const x of ls) if (porDoc[x.doc].length < 50) porDoc[x.doc].push({ cidade: x.cidade, nome: x.nome || '', ultima: String(x.data).slice(0, 10) });
      }
      return { porDoc };
    }));
    r.get('/acumulado/pdrs', sol, limitar({ nome: 'pdrs', max: 120, porDia: 5000 }), ler(async (req) => {
      const doc = String(req.query.doc || '').replace(/\D/g, '').slice(0, 14);
      if (!(doc.length === 11 || doc.length === 14)) return { pdrs: [] };
      const ls = await db.all(`SELECT DISTINCT ON (cidade_n) cidade, nome, data FROM solicitacoes_acum_base
        WHERE doc = ? ORDER BY cidade_n, data DESC LIMIT 50`, doc);
      return { pdrs: ls.map((x) => ({ cidade: x.cidade, nome: x.nome || '', ultima: String(x.data).slice(0, 10) })) };
    }));
    // O solicitante confere a tabela enquanto digita: menor que a base / que a data anterior da própria tabela, PDR sem base
    r.post('/acumulado/conferir', sol, limitar({ nome: 'conferir', max: 120, porDia: 3000 }), ler(async (req) => {
      const entrada = Array.isArray(req.body?.linhas) ? req.body.linhas.slice(0, 20_000) : [];
      const linhas = [];
      entrada.forEach((l, i) => {
        if (!Array.isArray(l)) return;
        const [data, doc, cidade, , ...vals] = l;
        const d = String(doc ?? '').replace(/\D/g, '').slice(0, 14);
        const v = vals.slice(0, 4);
        if (!isDate(data) || !d || !String(cidade ?? '').trim() || v.length < 4 || v.some((x) => !Number.isInteger(x) || x < 0)) return;
        linhas.push({ i, data, doc: d, cidade: String(cidade).slice(0, 120), ...Object.fromEntries(CAMPOS_ACUM.map(([c], k) => [c, v[k]])) });
      });
      const carga = await ultimaCarga();
      const conf = conferirAcumulado(linhas, carga ? await baseDosDocs(linhas.map((x) => x.doc)) : new Map(), { comBase: !!carga });
      return { carga: carga || null, resultado: conf };
    }));

    // Linhas da planilha para a tabela da tela (Acumulado · Inserção): todas, com o problema de cada uma
    r.get('/arquivos/:id/qima', ler(async (req) => {
      const a = await db.get(`SELECT a.nome, a.arquivo, a.dono_id, p.solicitante_id FROM solicitacoes_arquivos a
        LEFT JOIN solicitacoes_pedidos p ON p.id = a.pedido_id WHERE a.id = ?`, Number(req.params.id) || 0);
      if (!a || !(a.dono_id === req.user.id || a.solicitante_id === req.user.id)) throw new RuleError('Arquivo não encontrado', 404);
      const r = await lerPlanilhaQima(a, {});
      if (!r.todas) return { linhas: [], erros: r.erros, nome: a.nome };
      return { nome: a.nome, erros: [], linhas: r.todas.map((x) => ({ n: x.n, data: x.data, doc: x.doc, cidade: x.cidade, nome: x.nome,
        positive: x.positive, declared: x.declared, negative: x.negative, participant: x.participant, problemas: x.problemas })) };
    }));

    r.get('/arquivos/:id', async (req, res) => {
      try {
        const a = await db.get(`SELECT a.nome, a.arquivo, a.mime, a.dono_id, p.solicitante_id FROM solicitacoes_arquivos a
          LEFT JOIN solicitacoes_pedidos p ON p.id = a.pedido_id WHERE a.id = ?`, Number(req.params.id) || 0);
        if (!a || !(isCentral(req) || a.dono_id === req.user.id || a.solicitante_id === req.user.id)) return res.status(404).json({ error: 'Arquivo não encontrado' });
        res.setHeader('Content-Type', a.mime || 'application/octet-stream');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
        await arquivos.enviar(res, a.arquivo);
      } catch (e) { erro(res, e); }
    });

    // ------------------------------------------------------------ montar / validar o pedido
    async function lerPedido(t, b, { tipo, subtipo }, user) {
      if (!(await projetosAtivos(t)).includes(b.projeto)) throw new RuleError('Escolha o projeto.');
      const v = { projeto: b.projeto, cod_visita: null, id_carga: null, motivo: null, titulo: null, descricao: null, data_inicial: null, data_final: null };
      const falta = [];
      if (tipo === 'exclusao') {
        v.cod_visita = txt(b.cod_visita, 60); v.id_carga = txt(b.id_carga, 60); v.motivo = txt(b.motivo); v.descricao = txt(b.descricao);
        if (!v.cod_visita) falta.push('o código da visita'); if (!v.id_carga) falta.push('o ID da carga');
        if (!v.motivo) falta.push('o motivo'); if (!v.descricao) falta.push('a descrição');
      } else if (tipo === 'insercao') {
        v.cod_visita = txt(b.cod_visita, 60); v.descricao = txt(b.descricao);
        if (!v.cod_visita) falta.push('o código da visita'); if (!v.descricao) falta.push('a descrição');
      } else if (subtipo === 'insercao') {
        v.titulo = txt(b.titulo, 200); v.descricao = txt(b.descricao);
        v.data_inicial = isDate(b.data_inicial) ? b.data_inicial : null; v.data_final = isDate(b.data_final) ? b.data_final : null;
        if (!v.titulo) falta.push('o título'); if (!v.descricao) falta.push('a descrição');
        if (!v.data_inicial || !v.data_final) falta.push('o período (data inicial e final)');
        else if (v.data_final < v.data_inicial) throw new RuleError('A data final é antes da data inicial.');
      } else {
        v.descricao = txt(b.descricao); // observação opcional
      }
      if (falta.length) throw new RuleError(`Falta ${falta.join(', ')}.`);
      let linhas = null;
      if (tipo === 'acumulado' && subtipo === 'correcao') {
        const l = lerLinhas(b.linhas);
        if (l.avisos.length && !b.confirmar) throw new RuleError(`Aviso: ${l.avisos.join(' ')}`, 409, { avisos: l.avisos });
        linhas = l.linhas;
      }
      const arquivoId = b.arquivo_id ? Number(b.arquivo_id) : null;
      if (arquivoId) {
        const a = await t.get('SELECT dono_id, pedido_id FROM solicitacoes_arquivos WHERE id = ?', arquivoId);
        if (!a || a.dono_id !== user.id || a.pedido_id) throw new RuleError('Planilha inválida. Anexe de novo.');
      }
      return { v, linhas, arquivoId };
    }
    async function gravarLinhas(t, pid, linhas) {
      await t.run('DELETE FROM solicitacoes_linhas WHERE pedido_id = ?', pid);
      if (!linhas.length) return;
      // todas as linhas num INSERT só
      const valores = linhas.flatMap((l) => [pid, l.ordem, l.cod_visita, l.documento, l.data, l.negativa, l.declarada, l.positiva, l.participante]);
      await t.run(`INSERT INTO solicitacoes_linhas (pedido_id, ordem, cod_visita, documento, data, negativa, declarada, positiva, participante)
        VALUES ${linhas.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`, ...valores);
    }
    async function ligarArquivo(t, pid, arquivoId) {
      await t.run('UPDATE solicitacoes_arquivos SET ativo = FALSE WHERE pedido_id = ?', pid);
      await t.run('UPDATE solicitacoes_arquivos SET pedido_id = ?, ativo = TRUE WHERE id = ?', pid, arquivoId);
    }

    // ============================================================ SOLICITANTE
    r.get('/meus', sol, ler(async (req) => (await db.all(`${PEDIDOS} WHERE p.solicitante_id = ? ORDER BY p.id DESC`, req.user.id)).map(resumo)));

    const tipoDoCorpo = (b) => {
      const tipo = TIPOS[b.tipo] ? b.tipo : null;
      const subtipo = tipo === 'acumulado' ? (SUBTIPOS[b.subtipo] ? b.subtipo : null) : null;
      return { tipo, subtipo };
    };
    r.post('/meus', sol, hp((req) => conferirPlanilhaNova(req, tipoDoCorpo(req.body || {})), async (req, t, qima) => {
      const b = req.body || {};
      const { tipo, subtipo } = tipoDoCorpo(b);
      if (!tipo) throw new RuleError('Escolha o tipo da solicitação.');
      if (tipo === 'acumulado' && !subtipo) throw new RuleError('Escolha o tipo de acumulado.');
      const { v, linhas, arquivoId } = await lerPedido(t, b, { tipo, subtipo }, req.user);
      if (precisaAnexo(tipo, subtipo) && !arquivoId) throw new RuleError('Falta o anexo Excel.');
      const { id } = await t.get(`INSERT INTO solicitacoes_pedidos (solicitante_id, solicitante_nome, solicitante_email, projeto, tipo, subtipo, cod_visita, id_carga, motivo, titulo, descricao, data_inicial, data_final)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, req.user.id, req.user.name, req.user.email, v.projeto, tipo, subtipo, v.cod_visita, v.id_carga, v.motivo, v.titulo, v.descricao, v.data_inicial, v.data_final);
      await t.run('UPDATE solicitacoes_pedidos SET codigo = ? WHERE id = ?', codigoPedido(id), id);
      if (linhas) await gravarLinhas(t, id, linhas);
      if (arquivoId) await ligarArquivo(t, id, arquivoId);
      if (qima) await t.run("UPDATE solicitacoes_pedidos SET qima_status = 'aguardando', qima_linhas = ?, justificativa = ? WHERE id = ?", qima.linhas, qima.justificativa ?? null, id);
      if (qima?.justificativa) await msg(t, id, 'solicitante', req.user, `Justificativa — ${qima.menores} linha(s) fora da base ou com crescimento acima de 3 milhões: ${qima.justificativa}`);
      await msg(t, id, 'sistema', req.user, qima ? `Solicitação criada. Planilha conferida: ${qima.linhas} linha(s) prontas para importar no QIMA One.` : 'Solicitação criada.');
      const p = await getPedido(t, id);
      await paraCentral(t, p, `Nova solicitação ${p.codigo}`, `<b>Nova solicitação</b><br><br>${p.codigo} · ${tipoLabel(p)}<br>Solicitante: ${esc(p.solicitante_nome)}<br>Projeto: ${esc(p.projeto)}
        ${p.cod_visita ? `<br>Visita: ${esc(p.cod_visita)}` : ''}${p.titulo ? `<br>Título: ${esc(p.titulo)}` : ''}${linhas ? `<br>Linhas: ${linhas.length}` : ''}`);
      return { id, codigo: p.codigo };
    }));

    const meu = async (t, req) => {
      const p = await getPedido(t, req.params.id);
      if (p.solicitante_id !== req.user.id) throw new RuleError('Solicitação não encontrada', 404);
      return p;
    };

    r.put('/meus/:id', sol, hp(async (req) => {
      const p = await db.get('SELECT tipo, subtipo, solicitante_id FROM solicitacoes_pedidos WHERE id = ?', Number(req.params.id) || 0);
      return p && p.solicitante_id === req.user.id ? conferirPlanilhaNova(req, p) : null;
    }, async (req, t, qima) => {
      const p = await meu(t, req);
      if (!EDITAVEIS.includes(p.status)) throw new RuleError('Só dá para editar solicitações pendentes ou devolvidas para correção.');
      const b = req.body || {};
      const { v, linhas, arquivoId } = await lerPedido(t, b, p, req.user);
      if (precisaAnexo(p.tipo, p.subtipo) && !arquivoId && !p.anexo) throw new RuleError('Falta o anexo Excel.');
      const eraCorrecao = p.status === 'correcao';
      await t.run(`UPDATE solicitacoes_pedidos SET projeto = ?, cod_visita = ?, id_carga = ?, motivo = ?, titulo = ?, descricao = ?, data_inicial = ?, data_final = ?,
        status = 'pendente', updated_at = now() WHERE id = ?`, v.projeto, v.cod_visita, v.id_carga, v.motivo, v.titulo, v.descricao, v.data_inicial, v.data_final, p.id);
      if (linhas) await gravarLinhas(t, p.id, linhas);
      if (arquivoId) await ligarArquivo(t, p.id, arquivoId);
      // planilha nova: volta para a fila do QIMA One com a contagem nova
      if (qima) await t.run("UPDATE solicitacoes_pedidos SET qima_status = 'aguardando', qima_linhas = ?, qima_at = NULL, qima_por = NULL, justificativa = ? WHERE id = ?", qima.linhas, qima.justificativa ?? null, p.id);
      if (qima?.justificativa) await msg(t, p.id, 'solicitante', req.user, `Justificativa — ${qima.menores} linha(s) fora da base ou com crescimento acima de 3 milhões: ${qima.justificativa}`);
      const texto = `${eraCorrecao ? 'Solicitação corrigida e reenviada' : 'Solicitação editada'} pelo solicitante${arquivoId ? ` (planilha nova anexada${qima ? `, ${qima.linhas} linha(s) conferidas` : ''})` : ''}.`;
      await msg(t, p.id, 'solicitante', req.user, texto);
      if (eraCorrecao) await paraCentral(t, p, `${p.codigo} corrigida`, `${esc(p.solicitante_nome)} corrigiu a solicitação <b>${p.codigo}</b> (${tipoLabel(p)}). Ela voltou para Pendentes.`);
      return completo(t, await getPedido(t, p.id));
    }));

    r.post('/meus/:id/cancelar', sol, h(async (req, t) => {
      const p = await meu(t, req);
      if (!EDITAVEIS.includes(p.status)) throw new RuleError('Só dá para cancelar solicitações pendentes ou devolvidas para correção.');
      await t.run("UPDATE solicitacoes_pedidos SET status = 'cancelado', updated_at = now() WHERE id = ?", p.id);
      req.alvo = p.codigo; // req.alvo = sobre o que foi a ação (aparece em Administração › atividade da pessoa)
      await msg(t, p.id, 'sistema', req.user, `Cancelada por ${req.user.name}.`);
    }));

    // ============================================================ os dois lados
    r.get('/pedidos/:id', ler(async (req) => {
      const p = await getPedido(db, req.params.id);
      if (!podeVer(req, p)) throw new RuleError('Solicitação não encontrada', 404);
      await marcarLidas(db, req, p);
      return completo(db, await getPedido(db, p.id));
    }));

    // Só a conversa (a tela consulta de tempos em tempos enquanto o pedido está aberto)
    r.get('/pedidos/:id/mensagens', ler(async (req) => {
      const p = await db.get('SELECT id, solicitante_id FROM solicitacoes_pedidos WHERE id = ?', Number(req.params.id) || 0);
      if (!p || !podeVer(req, p)) throw new RuleError('Solicitação não encontrada', 404);
      await marcarLidas(db, req, p);
      return { mensagens: await mensagens(db, p.id) };
    }));

    r.post('/pedidos/:id/mensagens', h(async (req, t) => {
      const p = await getPedido(t, req.params.id);
      if (!podeVer(req, p)) throw new RuleError('Solicitação não encontrada', 404);
      const texto = txt(req.body?.texto, 4000);
      if (!texto) throw new RuleError('Escreva a mensagem antes de enviar.');
      const papel = req.body?.lado === 'central' && isCentral(req) ? 'central' : 'solicitante';
      if (papel === 'solicitante' && p.solicitante_id !== req.user.id) throw new RuleError('Só o solicitante escreve deste lado.', 403);
      await msg(t, p.id, papel, req.user, texto);
      req.alvo = p.codigo;
      await t.run('UPDATE solicitacoes_pedidos SET updated_at = now() WHERE id = ?', p.id);
      const corpo = `<b>${esc(req.user.name)}</b> escreveu sobre a solicitação <b>${p.codigo}</b> (${tipoLabel(p)}):<br><br>${esc(texto).replace(/\n/g, '<br>')}`;
      if (papel === 'central') await paraSolicitante(t, p, `${p.codigo} · mensagem da central`, corpo);
      else await paraCentral(t, p, `${p.codigo} · mensagem do solicitante`, corpo);
      return { mensagens: await mensagens(t, p.id) };
    }));

    // ============================================================ CENTRAL
    r.get('/central/pedidos', cen, ler(async (req) => {
      // feitos/cancelados: últimos 60 dias, a não ser que peça todos
      const antigos = req.query.todos === '1' ? 'TRUE' : "p.updated_at >= now() - interval '60 days'";
      return (await db.all(`${PEDIDOS} WHERE p.status IN ('pendente','analise','correcao') OR ${antigos} ORDER BY p.id DESC`)).map(resumo);
    }));

    r.post('/central/pedidos/:id/status', cen, h(async (req, t) => {
      const p = await getPedido(t, req.params.id);
      const novo = String(req.body?.status || '');
      const texto = txt(req.body?.mensagem, 4000);
      if (p.status === 'cancelado') throw new RuleError('Solicitação cancelada pelo solicitante.');
      if (!['analise', 'correcao', 'feito', 'pendente'].includes(novo)) throw new RuleError('Situação inválida.');
      if (novo === p.status) throw new RuleError(`A solicitação já está em "${STATUS[novo]}".`);
      // concluída só reabre para análise: voltar direto para pendente/correção liberaria o solicitante a editar o que já foi feito
      if (p.status === 'feito' && novo !== 'analise') throw new RuleError('Solicitação concluída: use "Reabrir" antes de mudar a situação.');
      if (novo === 'correcao' && !texto) throw new RuleError('Explique o que está errado para o solicitante corrigir.');
      await t.run(`UPDATE solicitacoes_pedidos SET status = ?, obs_central = COALESCE(?, obs_central), responsavel_id = ?, responsavel_nome = ?,
        concluido_at = ${novo === 'feito' ? 'now()' : 'NULL'}, updated_at = now() WHERE id = ?`, novo, texto, req.user.id, req.user.name, p.id);
      const rotulo = { analise: 'Em análise', correcao: 'Devolvida para correção', feito: 'Concluída', pendente: 'Voltou para pendente' }[novo];
      await msg(t, p.id, 'sistema', req.user, `${rotulo} por ${req.user.name}.`);
      req.alvo = `${p.codigo} → ${rotulo}`;
      if (texto) await msg(t, p.id, 'central', req.user, texto);
      if (novo === 'feito') {
        await paraSolicitante(t, p, `${p.codigo} concluída`, `Olá ${esc(p.solicitante_nome)},<br><br>Sua solicitação <b>${p.codigo}</b> (${tipoLabel(p)}) foi concluída pela central.<br><br>Observação: ${texto ? esc(texto) : 'sem observação.'}`);
      } else if (novo === 'correcao') {
        await paraSolicitante(t, p, `${p.codigo} precisa de correção`, `Olá ${esc(p.solicitante_nome)},<br><br>A central encontrou um problema na solicitação <b>${p.codigo}</b> (${tipoLabel(p)}):<br><br>
          ${esc(texto).replace(/\n/g, '<br>')}<br><br>Abra a solicitação no HUB, corrija e reenvie.`);
      }
      return completo(t, await getPedido(t, p.id));
    }));

    const baixarXlsx = (res, nome, xlsx) => {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
      res.send(xlsx);
    };

    r.get('/central/pedidos/:id/linhas.xlsx', cen, ler(async (req, res) => {
      const p = await getPedido(db, req.params.id);
      const linhas = await db.all('SELECT cod_visita, documento, data, negativa, declarada, positiva, participante FROM solicitacoes_linhas WHERE pedido_id = ? ORDER BY ordem', p.id);
      baixarXlsx(res, `${p.codigo}-correcao.xlsx`, files.xlsx([{ name: p.codigo, columns: [{ label: 'Código da visita', width: 18 }, { label: 'CNPJ / CPF', width: 20 }, { label: 'Data', type: 'date' },
        { label: 'Negativa', width: 12 }, { label: 'Declarada', width: 12 }, { label: 'Positiva', width: 12 }, { label: 'Participante', width: 12 }],
        rows: linhas.map((l) => [l.cod_visita, fmtDoc(l.documento), l.data, l.negativa, l.declarada, l.positiva, l.participante]) }]));
    }));

    // ------------------------------------------------------------ importação no QIMA One (Acumulado · Inserção)
    /** Pedido do Acumulado · Inserção com a planilha ativa já conferida (para a prévia e o CSV). */
    async function qimaDoPedido(id) {
      const p = await getPedido(db, id);
      if (!vaiParaQima(p.tipo, p.subtipo)) throw new RuleError('Esta solicitação não vai para o QIMA One (só Acumulado · Inserção).', 404);
      const arq = await db.get('SELECT nome, arquivo FROM solicitacoes_arquivos WHERE pedido_id = ? AND ativo ORDER BY id DESC LIMIT 1', p.id);
      if (!arq) throw new RuleError('A solicitação está sem planilha.', 404);
      return { p, arq, r: await lerPlanilhaQima(arq, { inicial: p.data_inicial, final: p.data_final }) };
    }

    // Fila para a importação (a extensão do QIMA One vai consumir esta lista)
    r.get('/central/qima/fila', cen, ler(async () => (await db.all(`${PEDIDOS} WHERE p.qima_status = 'aguardando' AND p.status IN ('pendente','analise')
      ORDER BY p.id`)).map((p) => ({ id: p.id, codigo: p.codigo, solicitante_nome: p.solicitante_nome, projeto: p.projeto, titulo: p.titulo,
      data_inicial: p.data_inicial, data_final: p.data_final, linhas: p.qima_linhas, status: p.status, created_at: p.created_at }))));

    // Prévia: o que vai para o QIMA One (primeiras linhas, totais, erros e avisos)
    r.get('/central/pedidos/:id/qima', cen, ler(async (req) => {
      const { p, arq, r: x } = await qimaDoPedido(req.params.id);
      return {
        status: p.qima_status, importado_em: p.qima_at, importado_por: p.qima_por, planilha: arq.nome,
        relatorio: typeof p.qima_relatorio === 'string' ? JSON.parse(p.qima_relatorio) : p.qima_relatorio || null,
        linhas: x.linhas.length, erros: x.erros, avisos: x.avisos, pronto: !x.erros.length,
        previa: x.linhas.slice(0, 15).map((l) => ({ n: l.n, data: l.data, documento: fmtDoc(l.doc), cidade: l.cidade, nome: l.nome,
          positivo: l.positive, declarado: l.declared, negativo: l.negative, participante: l.participant })),
      };
    }));

    // CSV pronto para o "Importar" dos Dados acumulados do QIMA One (UTF-8, ";", ordem do modelo)
    r.get('/central/pedidos/:id/qima.csv', cen, ler(async (req, res) => {
      const { p, r: x } = await qimaDoPedido(req.params.id);
      if (x.erros.length) throw new RuleError(`A planilha tem problemas e não gera o CSV: ${x.erros.slice(0, 5).join(' ')}`);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${p.codigo}-qimaone.csv"`);
      res.send(Buffer.from(x.csv, 'utf8'));
    }));

    // Resultado da importação, enviado pela extensão do QIMA One: o HUB monta o relatório (regras em regras.js),
    // marca como importado e deixa a solicitação Em análise. Quem decide (concluir ou devolver para correção) é a Central,
    // pelo painel da extensão (rota /qima/decisao abaixo) ou pelos botões normais do pedido no HUB.
    // Corpo: { aviso_previa, importadas: [linhas do QIMA One criadas agora], historico: [todas as linhas dos PDRs da planilha] }
    // Devolve o relatório e a sugestão: "correcao" se houver valor menor que o anterior ou linha que não entrou; senão "feito".
    r.post('/central/pedidos/:id/qima/resultado', cen, hp(async (req) => {
      const { p, r: x } = await qimaDoPedido(req.params.id);
      if (x.erros.length) throw new RuleError('A planilha desta solicitação tem problemas; não dá para registrar a importação.');
      const b = req.body || {};
      const lista = (v, max) => (Array.isArray(v) ? v.slice(0, max).map(linhaDoQima).filter(Boolean) : []);
      const importadas = lista(b.importadas, 25_000);
      const historico = lista(b.historico, 50_000);
      if (!importadas.length && !Array.isArray(b.importadas)) throw new RuleError('Envie as linhas importadas.');
      const rel = relatorioQima({ planilha: x.linhas, importadas, historico: historico.length ? historico : importadas, avisoPrevia: txt(b.aviso_previa, 600) });
      return { p, rel, texto: textoRelatorio(rel) };
    }, async (req, t, { p, rel, texto }) => {
      const atual = await getPedido(t, p.id);
      if (atual.status === 'cancelado') throw new RuleError('Solicitação cancelada pelo solicitante.');
      const por = `${req.user.name}${req.extTokenId ? ' (extensão)' : ''}`;
      await t.run(`UPDATE solicitacoes_pedidos SET qima_status = 'importado', qima_at = now(), qima_por = ?, qima_relatorio = ?::jsonb, updated_at = now() WHERE id = ?`,
        por, JSON.stringify(rel), p.id);
      await msg(t, p.id, 'sistema', req.user, `Importada no QIMA One por ${por}. Relatório pronto; a central decide se conclui ou devolve para correção.`);
      // sai de Pendentes: fica Em análise com quem importou, até a decisão
      if (atual.status === 'pendente') {
        await t.run("UPDATE solicitacoes_pedidos SET status = 'analise', responsavel_id = ?, responsavel_nome = ?, updated_at = now() WHERE id = ?", req.user.id, req.user.name, p.id);
      }
      const sugestao = rel.total_erros || rel.nao_encontradas.length ? 'correcao' : 'feito';
      return { ok: true, codigo: atual.codigo, relatorio: rel, texto, sugestao };
    }));

    // Decisão da Central depois da importação: "feito" (conclui) ou "correcao" (devolve ao solicitante).
    // O relatório gravado vai para a conversa e por e-mail; na correção ele é a explicação do que arrumar.
    r.post('/central/pedidos/:id/qima/decisao', cen, h(async (req, t) => {
      const p = await getPedido(t, req.params.id);
      if (!vaiParaQima(p.tipo, p.subtipo)) throw new RuleError('Esta solicitação não vai para o QIMA One.', 404);
      if (p.qima_status !== 'importado' || !p.qima_relatorio) throw new RuleError('Esta solicitação ainda não foi importada no QIMA One.');
      if (!['pendente', 'analise'].includes(p.status)) throw new RuleError(`A solicitação já está em "${STATUS[p.status]}".`);
      const decisao = req.body?.status === 'correcao' ? 'correcao' : req.body?.status === 'feito' ? 'feito' : null;
      if (!decisao) throw new RuleError('Escolha concluir ou devolver para correção.');
      const rel = typeof p.qima_relatorio === 'string' ? JSON.parse(p.qima_relatorio) : p.qima_relatorio;
      const texto = textoRelatorio(rel);
      const nota = txt(req.body?.mensagem, 2000);
      const por = `${req.user.name}${req.extTokenId ? ' (extensão)' : ''}`;
      const resumo = `Importada no QIMA One: ${rel.contagem.importadas} de ${rel.contagem.enviadas} linha(s)${rel.total_erros ? ` · ${rel.total_erros} valor(es) menor(es) que o anterior` : ''}${rel.total_saltos ? ` · ${rel.total_saltos} salto(s) grande(s)` : ''}${rel.nao_encontradas.length ? ` · ${rel.nao_encontradas.length} linha(s) não entraram` : ''}.`;
      const obs = decisao === 'correcao'
        ? `${nota ? `${nota}\n\n` : ''}Corrija a planilha conforme o relatório da importação (na conversa) e reenvie. ${resumo}`
        : `${nota ? `${nota}\n\n` : ''}${resumo} Veja o relatório na conversa.`;
      await t.run(`UPDATE solicitacoes_pedidos SET status = ?, obs_central = ?, responsavel_id = ?, responsavel_nome = ?,
        concluido_at = ${decisao === 'feito' ? 'now()' : 'NULL'}, updated_at = now() WHERE id = ?`, decisao, obs, req.user.id, req.user.name, p.id);
      await msg(t, p.id, 'central', req.user, nota ? `${nota}\n\n${texto}` : texto);
      await msg(t, p.id, 'sistema', req.user, decisao === 'feito' ? `Concluída por ${por}.` : `Devolvida para correção por ${por}.`);
      const corpo = `${nota ? `${esc(nota).replace(/\n/g, '<br>')}<br><br>` : ''}${esc(texto).replace(/\n/g, '<br>')}`;
      if (decisao === 'feito') {
        await paraSolicitante(t, p, `${p.codigo} importada no QIMA One`, `Olá ${esc(p.solicitante_nome)},<br><br>Sua planilha da solicitação <b>${p.codigo}</b> (${tipoLabel(p)}) foi importada no QIMA One e a solicitação foi concluída.<br><br>${corpo}`);
      } else {
        await paraSolicitante(t, p, `${p.codigo} precisa de correção`, `Olá ${esc(p.solicitante_nome)},<br><br>A planilha da solicitação <b>${p.codigo}</b> (${tipoLabel(p)}) foi importada no QIMA One, mas a conferência encontrou problemas.
          Corrija a planilha e reenvie pelo HUB.<br><br>${corpo}`);
      }
      req.alvo = `${p.codigo} → ${STATUS[decisao]}`;
      return { ok: true, codigo: p.codigo, status: decisao };
    }));

    // Marca como importado no QIMA One (ou volta para a fila)
    r.post('/central/pedidos/:id/qima', cen, h(async (req, t) => {
      const p = await getPedido(t, req.params.id);
      if (!vaiParaQima(p.tipo, p.subtipo)) throw new RuleError('Esta solicitação não vai para o QIMA One.', 404);
      if (p.status === 'cancelado') throw new RuleError('Solicitação cancelada pelo solicitante.');
      const novo = req.body?.status === 'aguardando' ? 'aguardando' : 'importado';
      if (novo === p.qima_status) throw new RuleError(novo === 'importado' ? 'Já está marcada como importada.' : 'Já está na fila.');
      await t.run(`UPDATE solicitacoes_pedidos SET qima_status = ?, qima_at = ${novo === 'importado' ? 'now()' : 'NULL'}, qima_por = ?, updated_at = now() WHERE id = ?`,
        novo, novo === 'importado' ? req.user.name : null, p.id);
      await msg(t, p.id, 'sistema', req.user, novo === 'importado'
        ? `Importada no QIMA One por ${req.user.name}${p.qima_linhas ? ` (${p.qima_linhas} linha(s))` : ''}.`
        : `Voltou para a fila de importação do QIMA One (${req.user.name}).`);
      req.alvo = `${p.codigo} → ${novo === 'importado' ? 'importada' : 'de volta à fila'}`;
      return completo(t, await getPedido(t, p.id));
    }));

    r.get('/central/exportar', cen, ler(async (_req, res) => {
      const ps = (await db.all(`${PEDIDOS} ORDER BY p.id`)).map(resumo);
      baixarXlsx(res, `solicitacoes-${hoje()}.xlsx`, files.xlsx([{ name: 'Solicitações', columns: [{ label: 'ID', width: 10 }, { label: 'Data', width: 17 }, { label: 'Solicitante', width: 24 }, { label: 'Projeto', width: 14 },
        { label: 'Tipo', width: 24 }, { label: 'Status', width: 18 }, { label: 'Código da visita', width: 16 }, { label: 'ID da carga', width: 14 }, { label: 'Título', width: 24 },
        { label: 'Período', width: 22 }, { label: 'Motivo', width: 30 }, { label: 'Descrição', width: 40 }, { label: 'Linhas', width: 8 }, { label: 'Anexo', width: 26 },
        { label: 'Responsável', width: 20 }, { label: 'Observação da central', width: 40 }, { label: 'Concluído em', width: 17 }],
        rows: ps.map((p) => [p.codigo, p.created_at, p.solicitante_nome, p.projeto, p.tipo_label, p.status_label, p.cod_visita, p.id_carga, p.titulo,
          p.data_inicial ? `${p.data_inicial} a ${p.data_final}` : '', p.motivo, p.descricao, p.linhas_qtd || '', p.anexo?.nome || '', p.responsavel_nome, p.obs_central, p.concluido_at]) }]));
    }));

    // projetos
    r.get('/central/projetos', cen, ler(() => db.all('SELECT id, nome, ativo FROM solicitacoes_projetos ORDER BY id')));
    r.post('/central/projetos', cen, h(async (req, t) => {
      const nome = txt(req.body?.nome, 80);
      if (!nome) throw new RuleError('Informe o nome do projeto.');
      if (await t.get('SELECT 1 FROM solicitacoes_projetos WHERE lower(nome) = lower(?)', nome)) throw new RuleError('Projeto já existe.');
      await t.run('INSERT INTO solicitacoes_projetos (nome) VALUES (?)', nome);
    }));
    r.put('/central/projetos/:id', cen, h(async (req, t) => {
      await t.run('UPDATE solicitacoes_projetos SET ativo = ? WHERE id = ?', !!req.body?.ativo, Number(req.params.id) || 0);
      req.alvo = `nº ${Number(req.params.id) || 0} → ${req.body?.ativo ? 'ativado' : 'desativado'}`;
    }));
  },
};
