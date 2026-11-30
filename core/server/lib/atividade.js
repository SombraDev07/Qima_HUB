// Atividade das pessoas: presença ("online"), tempo de uso e registro das ações.
//
// O que é guardado:
//   uso_periodos → blocos de uso contínuo: quem, por onde (site ou app), em que sistema, início e fim.
//   atividade    → cada alteração que deu certo: quem, por onde, qual rota e sobre qual item (código ou número).
// Nunca é guardado: senha, token, corpo da requisição, texto digitado, endereço com parâmetros ou IP.
//
// A produção é serverless (sem processo contínuo): o tempo sai da atividade registrada. A presença é gravada no máximo
// uma vez por minuto por pessoa. Se as tabelas ainda não existirem (publicação antes do "npm run migrate"),
// nada aqui interrompe o login nem o resto do site: o registro só fica desligado.
import { pg } from '../pg.js';

export const ONLINE_MIN = 5;                      // "online" = com atividade nos últimos 5 minutos
export const PAUSA_SEG = ONLINE_MIN * 60;         // pausa maior que isso encerra o bloco de uso
const GRAVAR_SEG = 50;                            // não estende o mesmo bloco mais de uma vez a cada ~minuto
const MEMORIA_MS = 60_000;                        // por instância: nem consulta o banco antes disso
const TROCA_MS = 5_000;                           // mudou de sistema: grava, mas nunca em rajada

const dias = Math.round(Number(process.env.QIMA_ATIVIDADE_RETENCAO_DIAS) || 180);
export const RETENCAO_DIAS = Math.min(730, Math.max(30, dias));

// ---------------------------------------------------------------- tabelas ausentes
export const semTabela = (e) => e?.code === '42P01' || e?.code === '42703';
let desligadoAte = 0;
function falhou(e) {
  if (semTabela(e)) {
    if (!desligadoAte) console.warn('[atividade] tabelas ainda não existem neste banco: rode "npm run migrate". O registro fica desligado até lá.');
    desligadoAte = Date.now() + 60_000;
  } else console.error('[atividade]', e.message);
}
const desligado = () => Date.now() < desligadoAte;

export const origemDe = (req) => req.atividadeOrigem || (req.extTokenId ? 'extensao' : req.appTokenId ? 'app' : 'site');

// ---------------------------------------------------------------- presença
const memoria = new Map(); // "pessoa|origem" → { t, modulo }

/** Marca que a pessoa está usando agora. modulo = null quando o pedido não é de um sistema (mantém o atual). */
export async function marcarUso(userId, origem, modulo = null) {
  if (desligado()) return;
  const chave = `${userId}|${origem}`;
  const agora = Date.now();
  const m = memoria.get(chave);
  if (m && (agora - m.t < TROCA_MS || (agora - m.t < MEMORIA_MS && (!modulo || modulo === m.modulo)))) return;
  if (memoria.size > 10_000) memoria.clear();
  memoria.set(chave, { t: agora, modulo: modulo || m?.modulo || null });
  try {
    await pg.tx(async (t) => {
      // duas abas ou instâncias ao mesmo tempo não podem criar dois blocos para a mesma pessoa
      await t.get('SELECT pg_advisory_xact_lock(7411, ?)', userId);
      const u = await t.get(`SELECT id, modulo, EXTRACT(EPOCH FROM (now() - fim))::float AS idade FROM uso_periodos
        WHERE user_id = ? AND origem = ? AND NOT encerrado ORDER BY fim DESC, id DESC LIMIT 1`, userId, origem);
      const novo = () => t.run('INSERT INTO uso_periodos (user_id, origem, modulo) VALUES (?, ?, ?)', userId, origem, modulo || u?.modulo || 'hub');
      if (!u || u.idade > PAUSA_SEG) await novo();
      else if (modulo && modulo !== u.modulo) { // trocou de sistema: o bloco anterior vai até agora
        await t.run('UPDATE uso_periodos SET fim = now() WHERE id = ?', u.id);
        await novo();
      } else if (u.idade >= GRAVAR_SEG) await t.run('UPDATE uso_periodos SET fim = now() WHERE id = ?', u.id);
    });
  } catch (e) { memoria.delete(chave); falhou(e); }
}

/** Saiu da conta: deixa de aparecer online naquela origem. */
async function encerrarUso(userId, origem) {
  memoria.delete(`${userId}|${origem}`);
  if (desligado()) return;
  try { await pg.run('UPDATE uso_periodos SET encerrado = TRUE WHERE user_id = ? AND origem = ? AND NOT encerrado', userId, origem); } catch (e) { falhou(e); }
}

// ---------------------------------------------------------------- ações
export const ACOES_LOGIN = ['POST /api/auth/login', 'POST /api/auth/app/login'];
export const ACOES_SAIDA = ['POST /api/auth/logout', 'POST /api/auth/app/logout', 'POST /api/auth/app/logout-all', 'POST /api/auth/ext/sair'];

// Pedidos que usam POST só para consultar, ou que são do próprio mecanismo
const IGNORAR = new Set([
  'hub POST /api/presenca', 'hub POST /api/app/push', 'hub DELETE /api/app/push',
  'solicitacoes POST /acumulado/pdrs', 'solicitacoes POST /acumulado/conferir',
]);
// Downloads de dados (exportar Excel, ZIP, PDF, CSV) também contam como ação
const EXPORTACAO = /(\/exportar|\/zip|\/pdf|\.xlsx|\.zip|\.pdf|\.csv|\/:arq)$/;
const CURTO = /^[\w.\-]{1,30}$/;

function descrever(req, res, codigo) {
  if (res.statusCode >= 400 || !req.route) return null;
  const usuario = req.user || req.atividadeUsuario;
  if (!usuario?.id) return null;
  const rota = `${req.baseUrl || ''}${req.route.path}`;
  const doSistema = /^\/api\/m\/([\w-]+|:key)(?=\/)/.exec(rota);
  const modulo = doSistema ? (doSistema[1] === ':key' ? String(req.params.key || 'hub').slice(0, 40) : doSistema[1]) : 'hub';
  const acao = `${req.method} ${doSistema ? rota.slice(doSistema[0].length) : rota}`;
  if (IGNORAR.has(`${modulo} ${acao}`)) return null;
  if (req.method === 'GET' && (!EXPORTACAO.test(acao) || req.query?.checar)) return null;
  // sobre o quê: o que o sistema informar em req.alvo, o código devolvido na resposta, ou os números da rota
  const doCaminho = Object.entries(req.params || {}).filter(([k, v]) => k !== 'key' && CURTO.test(String(v)))
    .map(([, v]) => (/^\d+$/.test(v) ? `nº ${v}` : v)).join(' · ');
  const alvo = String(req.alvo || codigo || doCaminho || '').slice(0, 200) || null;
  return { userId: usuario.id, email: usuario.email || null, origem: origemDe(req), modulo, acao, alvo };
}

async function gravarAcao(d) {
  if (ACOES_SAIDA.includes(d.acao)) await encerrarUso(d.userId, d.origem);
  if (desligado()) return;
  try {
    // a mesma ação repetida em seguida (salvamento automático, várias fotos) vira uma linha só, com a contagem
    const junto = await pg.run(`UPDATE atividade SET vezes = vezes + 1, created_at = now()
      WHERE id = (SELECT id FROM atividade WHERE user_id = ? AND created_at > now() - interval '2 minutes' ORDER BY created_at DESC, id DESC LIMIT 1)
        AND origem = ? AND modulo = ? AND acao = ? AND alvo IS NOT DISTINCT FROM ?::text`, d.userId, d.origem, d.modulo, d.acao, d.alvo);
    if (!junto.rowCount) {
      await pg.run(`INSERT INTO atividade (user_id, usuario_email, origem, modulo, acao, alvo, inicio) VALUES (?, ?, ?, ?, ?, ?, now() - (?::int * interval '1 millisecond'))`,
        d.userId, d.email, d.origem, d.modulo, d.acao, d.alvo, Math.min(Date.now() - d.chegada, 600_000));
    }
  } catch (e) { falhou(e); }
}

/**
 * Anota a ação antes de a resposta sair (na Vercel, o que roda depois da resposta pode não terminar).
 * Espera no máximo 3 segundos; se o banco demorar, a resposta segue mesmo assim.
 */
function acompanharResposta(req, res) {
  const chegada = Date.now();
  let codigo = null;
  const jsonOriginal = res.json;
  res.json = function (corpo) {
    if (typeof corpo?.codigo === 'string' && CURTO.test(corpo.codigo)) codigo = corpo.codigo;
    return jsonOriginal.call(this, corpo);
  };
  const fimOriginal = res.end;
  let esperando = false;
  res.end = function (...args) {
    if (esperando) return this;
    let dados = null;
    try { dados = descrever(req, res, codigo); } catch (e) { console.error('[atividade]', e.message); }
    if (!dados) return fimOriginal.apply(this, args);
    esperando = true;
    // para quem escreveu a rota a resposta já foi: evita uma segunda resposta enquanto gravamos
    Object.defineProperty(res, 'headersSent', { configurable: true, get: () => true });
    let relogio;
    Promise.race([
      gravarAcao({ ...dados, chegada }),
      new Promise((ok) => { relogio = setTimeout(ok, 3000); }),
    ]).catch(() => {}).finally(() => {
      clearTimeout(relogio);
      delete res.headersSent;
      res.end = fimOriginal;
      fimOriginal.apply(res, args);
    });
    return this;
  };
}

// ---------------------------------------------------------------- middleware (depois do loadUser)
const SEM_PRESENCA = /^\/api\/(presenca|auth\/logout|auth\/app\/logout(-all)?|auth\/ext\/sair|app\/push)$/;
// A conversa de uma solicitação se atualiza sozinha (inclusive em versões do app já instaladas): não é uso
const CONSULTA_AUTOMATICA = /^\/api\/m\/solicitacoes\/pedidos\/\d+\/mensagens$/;

export function registrarUso(sistemas) {
  return (req, res, next) => {
    const caminho = req.originalUrl.split('?')[0];
    acompanharResposta(req, res);
    const automatico = req.headers['x-automatico'] === '1' || (req.method === 'GET' && CONSULTA_AUTOMATICA.test(caminho));
    // a extensão do QIMA One é uma ferramenta automática: as ações dela são registradas, mas não contam como presença
    if (!req.user || automatico || req.extTokenId || SEM_PRESENCA.test(caminho)) return next();
    const chave = /^\/api\/m\/([\w-]+)\//.exec(caminho)?.[1];
    marcarUso(req.user.id, origemDe(req), chave && sistemas.has(chave) ? chave : null).then(() => next(), next);
  };
}

// ---------------------------------------------------------------- retenção
let ultimaFaxina = 0;
/** Apaga presença e ações mais antigas que o prazo (no máximo uma vez por hora por instância). */
export async function limparAtividade() {
  if (desligado() || Date.now() - ultimaFaxina < 3600_000) return;
  ultimaFaxina = Date.now();
  try {
    await pg.run(`DELETE FROM uso_periodos WHERE fim < now() - (?::int * interval '1 day')`, RETENCAO_DIAS);
    await pg.run(`DELETE FROM atividade WHERE created_at < now() - (?::int * interval '1 day')`, RETENCAO_DIAS);
  } catch (e) { falhou(e); }
}
