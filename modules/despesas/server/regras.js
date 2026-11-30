// Regras de negócio do Despesas (independentes de HTTP).
// Banco: Postgres. As funções que usam o banco recebem "db": o banco (pg) ou, dentro de transação, o "t".

export class RuleError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const hoje = () => new Date().toISOString().slice(0, 10);
export const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export const brDate = (s) => (isDate(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
export const brMoney = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const soDigitos = (s) => String(s || '').replace(/\D/g, '');
export const codigoPedido = (id) => `PED-${String(id).padStart(5, '0')}`;
export const codigoNota = (id) => `DESP-${String(id).padStart(5, '0')}`;
/** Lista de ids para usar em "IN (...)": só inteiros positivos; vazia vira "0" (não casa com nada). */
export const ids = (xs) => xs.map(Number).filter((n) => Number.isInteger(n) && n > 0).join(',') || '0';

export function fmtCnpj(s) {
  const d = soDigitos(s);
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d;
}

export function parseValor(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  const s = String(v ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

// ------------------------------------------------------------------ chave PIX
function cpfValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
/** Aceita também o CNPJ com letras (desde julho de 2026): nas 12 primeiras posições cada caractere vale o código ASCII menos 48. */
function cnpjValido(d) {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(.)\1{13}$/.test(d)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = pesos.reduce((s, p, i) => s + p * (d.charCodeAt(i) - 48), 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const semPontuacao = (s) => s.replace(/[\s.\-/()]/g, '');

/** A chave sem diferenças de digitação (pontos, maiúsculas, +55), para comparar uma com a outra. */
export function chavePixNormal(tipo, chave) {
  const s = String(chave || '').trim();
  if (tipo === 'CPF' || tipo === 'CNPJ') return semPontuacao(s).toUpperCase();
  if (tipo === 'Telefone') { const d = soDigitos(s); return d.length > 11 && d.startsWith('55') ? d.slice(2) : d; }
  return s.toLowerCase();
}

/** Confere o formato da chave pelo tipo. Devolve a mensagem de erro ou null. Não garante que a conta exista nem de quem é. */
export function erroDaChavePix(tipo, chave) {
  const s = String(chave || '').trim();
  const ok = {
    CPF: () => /^[\d.\-\s]+$/.test(s) && cpfValido(semPontuacao(s)),
    CNPJ: () => /^[0-9A-Za-z.\-/\s]+$/.test(s) && cnpjValido(semPontuacao(s).toUpperCase()),
    'E-mail': () => s.length <= 77 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
    Telefone: () => /^\+?[\d\s().-]+$/.test(s) && /^[1-9]{2}\d{8,9}$/.test(chavePixNormal('Telefone', s)),
    'Chave aleatória': () => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  }[tipo];
  if (!ok || !s) return 'Informe o tipo e a chave PIX para receber.';
  return ok() ? null : `A chave PIX não parece um(a) ${tipo} válido(a). Confira o tipo e a chave.`;
}

/**
 * Pedidos cuja chave PIX mudou em relação à que a pessoa já usava: compara com a do último reembolso PAGO;
 * se nunca houve pagamento, com um pedido anterior de chave diferente. Devolve Map(id → { tipo, chave, codigo, pago }).
 */
export async function trocasDePix(db, pedidos) {
  const out = new Map();
  if (!pedidos.length) return out;
  const todos = await db.all(`SELECT id, codigo, solicitante_id, pix_tipo, pix_chave, pago_em FROM despesas_pedidos
    WHERE solicitante_id IN (${ids([...new Set(pedidos.map((p) => p.solicitante_id))])}) AND status <> 'cancelado' ORDER BY id`);
  const marca = (p) => `${p.pix_tipo}|${chavePixNormal(p.pix_tipo, p.pix_chave)}`;
  const ordem = (a, b) => String(a.pago_em).localeCompare(String(b.pago_em)) || a.id - b.id;
  for (const p of pedidos) {
    if (p.status === 'cancelado') continue;
    const outros = todos.filter((q) => q.solicitante_id === p.solicitante_id && q.id !== p.id);
    const pago = outros.filter((q) => q.pago_em && (!p.pago_em || ordem(q, p) < 0)).sort(ordem).pop();
    const ref = pago || outros.filter((q) => q.id < p.id && marca(q) !== marca(p)).pop();
    if (ref && marca(ref) !== marca(p)) out.set(p.id, { tipo: ref.pix_tipo, chave: ref.pix_chave, codigo: ref.codigo, pago: !!pago });
  }
  return out;
}

/** Configuração do sistema (dias limite, tipos e centros de custo ativos) numa consulta só. */
export async function config(db) {
  const r = await db.get(`SELECT (SELECT valor FROM despesas_config WHERE chave = 'dias_limite') AS dias,
    (SELECT COALESCE(json_agg(nome ORDER BY id), '[]'::json) FROM despesas_tipos WHERE ativo) AS tipos,
    (SELECT COALESCE(json_agg(nome ORDER BY id), '[]'::json) FROM despesas_centros WHERE ativo) AS centros`);
  const arr = (v) => (typeof v === 'string' ? JSON.parse(v) : v || []);
  return { dias_limite: Number(r.dias) || 30, tipos: arr(r.tipos), centros: arr(r.centros) };
}

export function log(db, pedidoId, notaId, user, acao, detalhe = '') {
  return db.run('INSERT INTO despesas_historico (pedido_id, nota_id, user_id, user_nome, acao, detalhe) VALUES (?, ?, ?, ?, ?, ?)',
    pedidoId ?? null, notaId ?? null, user?.id ?? null, user?.name ?? 'sistema', acao, detalhe);
}

/**
 * Notas parecidas já existentes no banco, para VÁRIAS notas de uma vez (uma consulta, não 4 por nota).
 * Considera notas enviadas de qualquer pessoa e os rascunhos do próprio dono; a nota que esta substitui não conta.
 * Devolve Map(id da nota → lista de parecidas, cada uma com "motivos").
 */
export async function duplicadosDe(db, notas) {
  const out = new Map(notas.map((n) => [n.id, []]));
  if (!notas.length) return out;
  const VD = '(a.valor <> 0 AND a.data IS NOT NULL AND n.valor = a.valor AND n.data = a.data)';
  const FOTO = '(n.hash = a.hash OR (n.hash_original IS NOT NULL AND n.hash_original = COALESCE(a.hash_original, a.hash)))';
  const CHAVE = '(length(a.chave_acesso) = 44 AND n.chave_acesso = a.chave_acesso)';
  const NF = '(a.cnpj IS NOT NULL AND a.numero_nf IS NOT NULL AND n.cnpj = a.cnpj AND n.numero_nf = a.numero_nf)';
  const CVD = '(a.cnpj IS NOT NULL AND a.valor <> 0 AND a.data IS NOT NULL AND n.cnpj = a.cnpj AND n.valor = a.valor AND n.data = a.data)';
  const rows = await db.all(`
    SELECT a.id AS de, n.id, n.codigo, n.valor, n.data, n.status, n.dono_id, p.codigo AS pedido_codigo, p.solicitante_nome,
      n.cnpj, n.ia_status, n.ia_json, a.dono_id AS a_dono, a.cnpj AS a_cnpj, a.ia_status AS a_ia_status, a.ia_json AS a_ia_json,
      ${FOTO} AS m_foto, ${CHAVE} AS m_chave, ${NF} AS m_nf, ${CVD} AS m_cvd, ${VD} AS m_vd
    FROM despesas_notas a
    JOIN despesas_notas n ON n.id <> a.id AND n.id <> COALESCE(a.substitui_id, -1)
      AND n.status NOT IN ('cancelada','substituida') AND (n.status <> 'rascunho' OR n.dono_id = a.dono_id)
      AND (${FOTO} OR ${CHAVE} OR ${NF} OR ${CVD} OR ${VD})
    LEFT JOIN despesas_pedidos p ON p.id = n.pedido_id
    WHERE a.id IN (${ids(notas.map((n) => n.id))}) ORDER BY n.id`);
  for (const { de, m_foto, m_chave, m_nf, m_cvd, m_vd, cnpj, ia_status, ia_json, a_dono, a_cnpj, a_ia_status, a_ia_json, ...r } of rows) {
    const motivos = [m_foto && 'Mesma foto', m_chave && 'Mesma chave de acesso', m_nf && 'Mesma NF (CNPJ + número)', m_cvd && 'Mesmo CNPJ, valor e data'].filter(Boolean);
    // Só valor e data iguais: vale quando é da mesma pessoa ou quando um dos CNPJs não foi confirmado pela leitura
    // (apagar ou trocar o CNPJ não pode sumir com o alerta). Duas pessoas, CNPJs diferentes e lidos pela IA: não é alerta.
    if (!motivos.length && m_vd && (r.dono_id === a_dono || !cnpjConfirmado({ cnpj, ia_status, ia_json })
      || !cnpjConfirmado({ cnpj: a_cnpj, ia_status: a_ia_status, ia_json: a_ia_json }))) motivos.push('Mesmo valor e data (conferir)');
    if (motivos.length) out.get(de).push({ ...r, motivos });
  }
  return out;
}

/** CNPJ e número que a IA leu no documento (o que o solicitante não consegue mudar), normalizados como na gravação. */
function leituraDaIa(n) {
  if (n.ia_status !== 'ok' || !n.ia_json) return {};
  let r;
  try { r = JSON.parse(n.ia_json) || {}; } catch { return {}; }
  const chave = soDigitos(r.chave_acesso);
  return {
    cnpj: soDigitos(r.cnpj) || (chave.length === 44 ? chave.slice(6, 20) : ''),
    numero_nf: soDigitos(r.numero_nf).replace(/^0+/, ''),
  };
}
const cnpjConfirmado = (n) => !!n.cnpj && leituraDaIa(n).cnpj === n.cnpj;

/** Alertas que a central precisa reconhecer um a um antes de aprovar em lote (a tela usa a mesma lista). */
export const PEDEM_CONFIRMACAO = ['duplicada', 'valor_alterado', 'data_alterada', 'cnpj_alterado', 'nf_alterada'];

/** Alertas para a central (e para o solicitante). "parecidas" = quantas notas parecidas existem no banco. */
export function alertas(n, cfg, parecidas = 0) {
  const out = [];
  if (!isDate(n.data)) out.push({ tipo: 'sem_data', texto: 'Sem data da despesa' });
  else {
    const d = diasEntre(n.data, hoje());
    if (d > cfg.dias_limite) out.push({ tipo: 'data_antiga', texto: `Data antiga (há ${d} dias)` });
    if (d < 0) out.push({ tipo: 'data_futura', texto: 'Data no futuro' });
  }
  if (!(n.valor > 0)) out.push({ tipo: 'sem_valor', texto: 'Sem valor' });
  if (n.ia_status === 'ok') {
    if (n.ia_valor != null && n.valor != null && Math.abs(n.ia_valor - n.valor) > 0.009) out.push({ tipo: 'valor_alterado', texto: `Valor diferente do lido pela IA (${brMoney(n.ia_valor)})` });
    if (n.ia_data && n.data && n.ia_data !== n.data) out.push({ tipo: 'data_alterada', texto: `Data diferente da lida pela IA (${brDate(n.ia_data)})` });
  } else if (n.ia_status === 'falhou') out.push({ tipo: 'ia_falhou', texto: 'A IA não conseguiu ler esta nota' });
  const lido = leituraDaIa(n);
  if (lido.cnpj && lido.cnpj !== (n.cnpj || '')) out.push({ tipo: 'cnpj_alterado', texto: n.cnpj ? 'CNPJ diferente do lido pela IA' : 'CNPJ lido pela IA foi apagado' });
  if (lido.numero_nf && lido.numero_nf !== (n.numero_nf || '')) out.push({ tipo: 'nf_alterada', texto: n.numero_nf ? `Número da NF diferente do lido pela IA (${lido.numero_nf})` : `Número da NF lido pela IA (${lido.numero_nf}) foi apagado` });
  if (parecidas) out.push({ tipo: 'duplicada', texto: `${parecidas} nota(s) parecida(s) no banco` });
  return out;
}

/** Recalcula totais e status do pedido a partir das notas. Retorna o pedido atualizado e se acabou de concluir. */
export async function recalcPedido(db, pedidoId) {
  const p = await db.get('SELECT * FROM despesas_pedidos WHERE id = ?', pedidoId);
  if (!p || p.status === 'cancelado') return { pedido: p, concluiu: false };
  const ativas = await db.all("SELECT status, valor, valor_aprovado FROM despesas_notas WHERE pedido_id = ? AND status IN ('aguardando','ok','recusada')", pedidoId);
  const total = ativas.reduce((s, n) => s + (n.valor || 0), 0);
  const aprovado = ativas.filter((n) => n.status === 'ok').reduce((s, n) => s + (n.valor_aprovado ?? n.valor ?? 0), 0);
  let status = 'aguardando';
  if (ativas.length && !ativas.some((n) => n.status === 'aguardando')) {
    status = ativas.every((n) => n.status === 'ok') ? 'aprovado' : ativas.every((n) => n.status === 'recusada') ? 'reprovado' : 'parcial';
  }
  const concluiu = status !== 'aguardando' && p.status === 'aguardando';
  const pedido = await db.get(`UPDATE despesas_pedidos SET total_declarado = ?, total_aprovado = ?, status = ?,
    analisado_at = ${concluiu ? 'now()' : 'analisado_at'}, updated_at = now() WHERE id = ? RETURNING *`,
  Math.round(total * 100) / 100, Math.round(aprovado * 100) / 100, status, pedidoId);
  return { pedido, concluiu };
}

export const STATUS_LABEL = { aguardando: 'Aguardando central', aprovado: 'Aprovado', parcial: 'Aprovado parcial', reprovado: 'Reprovado', cancelado: 'Cancelado' };
export const NOTA_LABEL = { rascunho: 'Rascunho', aguardando: 'Aguardando', ok: 'OK', recusada: 'Recusada', substituida: 'Substituída', cancelada: 'Cancelada' };
