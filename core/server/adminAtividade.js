// Administração › Contas: quem está online, quanto cada pessoa usa o HUB e o que ela fez.
// Montado dentro do adminRouter (só administradores, só no site).
//
// A linha do tempo junta, sem inventar nada:
//   1. o registro de ações do núcleo (tabela "atividade", a partir desta versão);
//   2. os históricos que os sistemas já gravavam (dão o detalhe e mostram o que é anterior);
//   3. os eventos de segurança (audit_log).
// Um histórico gravado durante uma ação registrada aparece como detalhe dela, para não repetir a linha.
import { pg } from './pg.js';
import { a, aparelhosDoUsuario } from './auth.js';
import { auditar, ipDe } from './lib/seguranca.js';
import { registry } from './moduleLoader.js';
import { rotular } from './lib/atividadeRotulos.js';
import { ACOES_LOGIN, ACOES_SAIDA, ONLINE_MIN, PAUSA_SEG, RETENCAO_DIAS, semTabela } from './lib/atividade.js';

const FUSO_HORAS = Number(process.env.QIMA_FUSO_HORAS ?? -3);
const VISITA_SEG = 30 * 60; // intervalo maior que isso conta como um novo acesso
const DIA = 86_400;
const iso = (seg) => new Date(seg * 1000).toISOString();
/** Data local (AAAA-MM-DD) → segundos do começo do dia. */
const inicioDoDia = (data) => Date.parse(`${data}T00:00:00Z`) / 1000 - FUSO_HORAS * 3600;
const dataLocal = (seg) => new Date((seg + FUSO_HORAS * 3600) * 1000).toISOString().slice(0, 10);
const agoraDoBanco = async () => Number((await pg.get('SELECT EXTRACT(EPOCH FROM now())::float AS t')).t);
const titulo = (chave) => (chave === 'hub' ? 'Início, conta e administração' : registry.get(chave)?.manifest.title || chave);

/** Se as tabelas ainda não existem, devolve o valor "vazio" em vez de quebrar a tela. */
async function tolerar(fn, vazio) {
  try { return await fn(); } catch (e) { if (semTabela(e)) return vazio; throw e; }
}

// ---------------------------------------------------------------- online e última atividade
async function presencaDe(userId = null) {
  const so = userId ? 'AND p.user_id = ?' : '';
  const params = userId ? [userId] : [];
  const ultimas = await pg.all(`SELECT DISTINCT ON (p.user_id) p.user_id, p.origem, p.modulo, EXTRACT(EPOCH FROM p.fim)::float AS t
    FROM uso_periodos p WHERE TRUE ${so} ORDER BY p.user_id, p.fim DESC, p.id DESC`, ...params);
  const online = await pg.all(`SELECT p.user_id, p.origem, p.modulo, EXTRACT(EPOCH FROM p.fim)::float AS t
    FROM uso_periodos p JOIN users u ON u.id = p.user_id AND u.active
    WHERE NOT p.encerrado AND p.fim > now() - (?::int * interval '1 minute') ${so} ORDER BY p.fim, p.id`, ONLINE_MIN, ...params);
  const out = {};
  for (const x of ultimas) out[x.user_id] = { online: false, ultima: iso(x.t), hoje: null, origem: x.origem, modulo: x.modulo, modulo_titulo: titulo(x.modulo), onde: [] };
  // "entrou hoje" = usou o HUB hoje (horário de Brasília), mesmo sem digitar a senha de novo; guarda desde que horas
  const meiaNoite = iso(inicioDoDia(dataLocal(await agoraDoBanco())));
  const hoje = await pg.all(`SELECT p.user_id, EXTRACT(EPOCH FROM MIN(GREATEST(p.inicio, ?::timestamptz)))::float AS t
    FROM uso_periodos p WHERE p.fim >= ?::timestamptz ${so} GROUP BY p.user_id`, meiaNoite, meiaNoite, ...params);
  for (const x of hoje) if (out[x.user_id]) out[x.user_id].hoje = iso(x.t);
  const onde = new Map(); // o mais recente de cada origem
  for (const x of online) onde.set(`${x.user_id}|${x.origem}`, x);
  for (const x of onde.values()) {
    const p = out[x.user_id];
    p.online = true;
    p.onde.push({ origem: x.origem, modulo: x.modulo, modulo_titulo: titulo(x.modulo), t: x.t });
  }
  for (const p of Object.values(out)) {
    if (!p.online) continue;
    p.onde.sort((x, y) => y.t - x.t);
    Object.assign(p, { origem: p.onde[0].origem, modulo: p.onde[0].modulo, modulo_titulo: p.onde[0].modulo_titulo });
  }
  return out;
}

// ---------------------------------------------------------------- tempo de uso
/** Junta intervalos [início, fim] que se sobrepõem ou ficam a até "folga" segundos um do outro. */
function unir(intervalos, folga = 0) {
  const out = [];
  for (const [i, f] of [...intervalos].sort((x, y) => x[0] - y[0])) {
    const u = out[out.length - 1];
    if (u && i <= u[1] + folga) u[1] = Math.max(u[1], f);
    else out.push([i, f]);
  }
  return out;
}
const segundos = (intervalos) => Math.round(unir(intervalos).reduce((s, [i, f]) => s + (f - i), 0));

const JANELAS = [['hoje', 1], ['d7', 7], ['d30', 30]];

async function usoDe(userId) {
  const agora = await agoraDoBanco();
  const hoje = inicioDoDia(dataLocal(agora));
  const desde = hoje - 29 * DIA;
  const periodos = await pg.all(`SELECT origem, modulo, EXTRACT(EPOCH FROM inicio)::float AS i, EXTRACT(EPOCH FROM fim)::float AS f
    FROM uso_periodos WHERE user_id = ? AND fim >= ?::timestamptz`, userId, iso(desde));
  const acoes = await pg.all(`SELECT modulo, origem, acao, vezes, EXTRACT(EPOCH FROM created_at)::float AS t
    FROM atividade WHERE user_id = ? AND created_at >= ?::timestamptz`, userId, iso(desde));

  const tempo = {};
  const porModulo = new Map();
  const porOrigem = new Map();
  const linha = (mapa, chave, extra) => {
    if (!mapa.has(chave)) mapa.set(chave, { chave, ...extra, ...Object.fromEntries(JANELAS.map(([j]) => [j, { segundos: 0, acoes: 0 }])) });
    return mapa.get(chave);
  };
  for (const [janela, n] of JANELAS) {
    const corte = hoje - (n - 1) * DIA;
    const meus = periodos.filter((p) => p.f >= corte).map((p) => ({ ...p, i: Math.max(p.i, corte) }));
    const todos = meus.map((p) => [p.i, p.f]);
    const feitas = acoes.filter((x) => x.t >= corte);
    tempo[janela] = {
      segundos: segundos(todos),
      acessos: unir(todos, VISITA_SEG).length,
      logins: feitas.filter((x) => ACOES_LOGIN.includes(x.acao)).reduce((s, x) => s + x.vezes, 0),
      acoes: 0,
      dias_com_uso: new Set(meus.flatMap((p) => [dataLocal(p.i), dataLocal(p.f)])).size,
    };
    const agrupar = (mapa, campo, extra) => {
      const grupos = new Map();
      for (const p of meus) { if (!grupos.has(p[campo])) grupos.set(p[campo], []); grupos.get(p[campo]).push([p.i, p.f]); }
      for (const [chave, v] of grupos) linha(mapa, chave, extra(chave))[janela].segundos = segundos(v);
    };
    agrupar(porModulo, 'modulo', (k) => ({ titulo: titulo(k) }));
    agrupar(porOrigem, 'origem', () => ({}));
    for (const x of feitas) {
      if (ACOES_LOGIN.includes(x.acao) || ACOES_SAIDA.includes(x.acao)) continue;
      tempo[janela].acoes += x.vezes;
      linha(porModulo, x.modulo, { titulo: titulo(x.modulo) })[janela].acoes += x.vezes;
      linha(porOrigem, x.origem, {})[janela].acoes += x.vezes;
    }
  }
  const ordenar = (m) => [...m.values()].sort((x, y) => y.d30.segundos - x.d30.segundos || y.d30.acoes - x.d30.acoes);
  return { tempo, por_sistema: ordenar(porModulo), por_origem: ordenar(porOrigem) };
}

// ---------------------------------------------------------------- linha do tempo
const T = (col) => `EXTRACT(EPOCH FROM ${col})::float AS t`;
const NO_PERIODO = (col) => `${col} >= ?::timestamptz AND ${col} < ?::timestamptz`;

/** Históricos dos sistemas. Cada consulta devolve t, texto, detalhe, ref (código do item). */
const historico = (tabela, { quem = 'h.user_id', juntar, ref }) => (u, de, ate, lim) => pg.all(
  `SELECT ${T('h.created_at')}, h.acao AS texto, h.detalhe, ${ref} AS ref FROM ${tabela} h ${juntar}
   WHERE ${quem} = ? AND ${NO_PERIODO('h.created_at')} ORDER BY h.created_at DESC, h.id DESC LIMIT ?`, u.id, de, ate, lim);
const comPedido = (sistema) => ({ juntar: `LEFT JOIN ${sistema}_pedidos p ON p.id = h.pedido_id`, ref: 'p.codigo' });

const HORAS_ACAO = { criada: 'Distrito criado', importada: 'Planejamento importado', enviada: 'Enviado para aprovação', aprovada: 'Aprovado', reprovada: 'Reprovado', descartada: 'Rascunho descartado', parametros: 'Valores do planejamento alterados' };

const FONTES = [
  { modulo: 'contratacao', ler: historico('contratacao_historico', comPedido('contratacao')) },
  { modulo: 'despesas', ler: historico('despesas_historico', comPedido('despesas')) },
  { modulo: 'frotas', ler: historico('frotas_historico', { quem: 'h.autor_id', ...comPedido('frotas') }) },
  { modulo: 'hospedagens', ler: historico('hospedagens_historico', comPedido('hospedagens')) },
  { modulo: 'nota_nf', ler: historico('nota_nf_historico', { juntar: 'LEFT JOIN nota_nf_notas n ON n.id = h.nota_id', ref: 'n.codigo' }) },
  { modulo: 'viagem', ler: historico('viagem_historico', comPedido('viagem')) },
  {
    modulo: 'horas_auditoria',
    ler: async (u, de, ate, lim) => (await pg.all(`SELECT ${T('h.created_at')}, h.acao, h.nota AS detalhe, h.distrito_nome AS ref FROM horas_eventos h
      WHERE h.por_id = ? AND ${NO_PERIODO('h.created_at')} ORDER BY h.created_at DESC, h.id DESC LIMIT ?`, u.id, de, ate, lim))
      .map((x) => ({ ...x, texto: HORAS_ACAO[x.acao] || x.acao })),
  },
  {
    // Esta tabela antiga guarda só o NOME de quem fez: só entra se nenhuma outra conta tiver o mesmo nome
    modulo: 'equipamentos',
    peloNome: true,
    ler: (u, de, ate, lim) => pg.all(`SELECT ${T('h.created_at')}, h.acao AS texto, h.detalhe, string_agg(e.patrimonio, ', ' ORDER BY e.patrimonio) AS ref
      FROM equipamentos_historico h LEFT JOIN equipamentos_itens e ON e.id = h.equipamento_id
      WHERE h.usuario_nome = ? AND ${NO_PERIODO('h.created_at')}
      GROUP BY h.created_at, h.acao, h.detalhe ORDER BY h.created_at DESC LIMIT ?`, u.name, de, ate, lim),
  },
  {
    // Solicitações não tem tabela de histórico: valem os avisos automáticos da conversa. O texto das mensagens não é mostrado.
    modulo: 'solicitacoes',
    ler: (u, de, ate, lim) => pg.all(`SELECT ${T('h.created_at')},
        CASE WHEN h.papel = 'sistema' THEN h.texto ELSE 'Mensagem na conversa' END AS texto, NULL AS detalhe, p.codigo AS ref
      FROM solicitacoes_mensagens h LEFT JOIN solicitacoes_pedidos p ON p.id = h.pedido_id
      WHERE h.autor_id = ? AND ${NO_PERIODO('h.created_at')} ORDER BY h.created_at DESC, h.id DESC LIMIT ?`, u.id, de, ate, lim),
  },
];

const SEGURANCA = {
  login_falhou: 'Senha errada no login com este e-mail', login_bloqueado: 'Login bloqueado (excesso de tentativas) com este e-mail',
  login_desbloqueado: 'Desbloqueou um login', senha_alterada: 'Senha alterada', senha_redefinida: 'Senha redefinida pelo link',
  senha_link_pedido: 'Link de senha pedido', senha_link_gerado: 'Gerou link de senha', usuario_criado: 'Conta criada',
  usuario_alterado: 'Conta alterada', usuario_excluido: 'Conta excluída', sistema_alterado: 'Sistema alterado', ia_alterada: 'Configuração de IA alterada',
  app_contato_alterado: 'Contato do app alterado', app_login: 'Entrou no app', app_logout_todos: 'Desconectou todos os aparelhos',
  app_aparelho_desconectado: 'Aparelho desconectado', extensao_conectada: 'Extensão conectada', extensao_desconectada: 'Extensão desconectada',
  atividade_consultada: 'Consultou a atividade de uma conta',
};

async function linhaDoTempo(u, { de, ate, modulo, limite }) {
  const ini = iso(inicioDoDia(de));
  const fim = iso(inicioDoDia(ate) + DIA);
  const lim = limite + 1;
  const truncadas = []; // horário do item mais antigo de cada fonte que não coube inteira
  const comLimite = (linhas) => { if (linhas.length > limite) { linhas.length = limite; truncadas.push(linhas[limite - 1].t); } return linhas; };
  const falhas = [];

  const acoes = comLimite(await tolerar(() => pg.all(`SELECT origem, modulo, acao, alvo, vezes, ${T('created_at')}, EXTRACT(EPOCH FROM inicio)::float AS i
    FROM atividade WHERE user_id = ? AND ${NO_PERIODO('created_at')} ${modulo ? 'AND modulo = ?' : ''}
    ORDER BY created_at DESC, id DESC LIMIT ?`, u.id, ini, fim, ...(modulo ? [modulo] : []), lim), []))
    .map((x) => ({
      t: x.t, i: x.i, modulo: x.modulo, origem: x.origem, titulo: rotular(x.modulo, x.acao), alvo: x.alvo, vezes: x.vezes, detalhes: [], registro: true,
    }));

  const homonimo = !!(await pg.get('SELECT 1 FROM users WHERE name = ? AND id <> ? LIMIT 1', u.name, u.id));
  const antigos = [];
  await Promise.all(FONTES.filter((f) => (!modulo || f.modulo === modulo) && !(f.peloNome && homonimo)).map(async (f) => {
    try {
      for (const x of comLimite(await f.ler(u, ini, fim, lim))) antigos.push({ ...x, modulo: f.modulo, pelo_nome: !!f.peloNome });
    } catch (e) {
      if (!semTabela(e)) { console.error(`[atividade] histórico de ${f.modulo}:`, e.message); falhas.push(titulo(f.modulo)); }
    }
  }));
  if (!modulo || modulo === 'hub') {
    // tentativas de login sem sessão só têm o e-mail
    const linhas = await pg.all(`SELECT ${T('created_at')}, acao, detalhe FROM audit_log
      WHERE (usuario_id = ? OR (usuario_id IS NULL AND lower(usuario_email) = ?)) AND ${NO_PERIODO('created_at')}
      ORDER BY created_at DESC, id DESC LIMIT ?`, u.id, u.email.toLowerCase(), ini, fim, lim);
    for (const x of comLimite(linhas)) antigos.push({ t: x.t, texto: SEGURANCA[x.acao] || x.acao, detalhe: x.detalhe, ref: null, modulo: 'hub', seguranca: true });
  }

  // cada linha de histórico vira detalhe da ação durante a qual foi gravada. As duas datas são do relógio do banco;
  // a folga de 1 s cobre a viagem até ele. Entre ações vizinhas ganha a que contém o horário e, depois, a mais próxima do fim.
  const soltos = [];
  for (const h of antigos) {
    let melhor = null;
    let nota = Infinity;
    for (const x of acoes) {
      const fora = Math.max(x.i - h.t, h.t - x.t, 0);
      if (fora > 1) continue;
      const n = (x.modulo === h.modulo ? 0 : 10_000) + fora * 1000 + Math.abs(x.t - h.t);
      if (n < nota) { melhor = x; nota = n; }
    }
    if (melhor) {
      const d = { ref: h.ref || null, texto: h.texto, detalhe: h.detalhe || null };
      const repete = !d.ref && !d.detalhe && d.texto === melhor.titulo; // ex.: "Entrou no app" duas vezes
      if (!repete && !melhor.detalhes.some((y) => y.ref === d.ref && y.texto === d.texto && y.detalhe === d.detalhe)) melhor.detalhes.push(d);
    } else {
      soltos.push({
        t: h.t, modulo: h.modulo, origem: null, titulo: h.texto, alvo: h.ref || null, vezes: 1,
        detalhes: h.detalhe ? [{ ref: null, texto: h.detalhe, detalhe: null }] : [], registro: false, pelo_nome: !!h.pelo_nome, seguranca: !!h.seguranca,
      });
    }
  }

  // se alguma fonte foi cortada, só mostra até onde todas estão completas
  const corte = truncadas.length ? Math.max(...truncadas) : -Infinity;
  const todos = [...acoes, ...soltos].filter((x) => x.t >= corte).sort((x, y) => y.t - x.t);
  return {
    mais: truncadas.length > 0 || todos.length > limite,
    falhas,
    nome_repetido: homonimo,
    eventos: todos.slice(0, limite).map(({ t, i, ...x }) => ({
      ...x, quando: iso(t), modulo_titulo: titulo(x.modulo), detalhes: x.detalhes.slice(0, 30), mais_detalhes: Math.max(0, x.detalhes.length - 30),
    })),
  };
}

// ---------------------------------------------------------------- rotas
export function rotasAtividade(r) {
  const conta = async (req, res) => {
    const u = await pg.get('SELECT id, name, email, is_admin, active, created_at FROM users WHERE id = ?', Number(req.params.id) || 0);
    if (!u) res.status(404).json({ error: 'Usuário não encontrado' });
    return u;
  };

  // lista de contas: quem está online e a última atividade (a tela consulta sozinha, marcada como automática)
  r.get('/presenca', a(async (_req, res) => {
    res.json(await tolerar(async () => {
      const desde = await pg.get('SELECT EXTRACT(EPOCH FROM MIN(inicio))::float AS t FROM uso_periodos');
      return { disponivel: true, online_min: ONLINE_MIN, desde: desde?.t ? iso(desde.t) : null, usuarios: await presencaDe() };
    }, { disponivel: false, online_min: ONLINE_MIN, desde: null, usuarios: {} }));
  }));

  // uma pessoa: online, tempo (hoje, 7 e 30 dias), uso por sistema e por origem, acessos conectados
  r.get('/users/:id/uso', a(async (req, res) => {
    const u = await conta(req, res);
    if (!u) return;
    // consultar dados de uma pessoa fica registrado (uma vez por abertura da tela, não nas atualizações automáticas)
    if (req.headers['x-automatico'] !== '1') await auditar('atividade_consultada', { usuario: req.user, ip: ipDe(req), detalhe: u.email });
    const base = { conta: u, online_min: ONLINE_MIN, pausa_min: PAUSA_SEG / 60, visita_min: VISITA_SEG / 60, retencao_dias: RETENCAO_DIAS };
    const uso = await tolerar(async () => {
      const desde = await pg.get('SELECT EXTRACT(EPOCH FROM MIN(inicio))::float AS t FROM uso_periodos');
      return { disponivel: true, desde: desde?.t ? iso(desde.t) : null, presenca: (await presencaDe(u.id))[u.id] || null, ...(await usoDe(u.id)) };
    }, { disponivel: false, desde: null, presenca: null, tempo: null, por_sistema: [], por_origem: [] });
    const aparelhos = await aparelhosDoUsuario(u.id);
    const site = await pg.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ? AND (ultimo_uso IS NULL OR ultimo_uso > ?)',
      u.id, Date.now(), Date.now() - 2 * 3600_000);
    res.json({ ...base, ...uso, conectado: { sessoes_site: Number(site.n), aparelhos } });
  }));

  // linha do tempo: ?de=AAAA-MM-DD&ate=AAAA-MM-DD&modulo=<chave|hub>&limite=100
  r.get('/users/:id/atividade', a(async (req, res) => {
    const u = await conta(req, res);
    if (!u) return;
    const hoje = dataLocal(await agoraDoBanco());
    const data = (v, padrao) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : padrao);
    const ate = data(req.query.ate, hoje);
    const de = data(req.query.de, dataLocal(inicioDoDia(ate) - 29 * DIA));
    if (de > ate) return res.status(400).json({ error: 'A data inicial é depois da final.' });
    const m = typeof req.query.modulo === 'string' ? req.query.modulo : '';
    if (m && m !== 'hub' && !registry.has(m)) return res.status(400).json({ error: 'Sistema não encontrado' });
    const limite = Math.min(1000, Math.max(20, Math.round(Number(req.query.limite)) || 100));
    res.json({ de, ate, modulo: m, limite, ...(await linhaDoTempo(u, { de, ate, modulo: m, limite })) });
  }));
}
