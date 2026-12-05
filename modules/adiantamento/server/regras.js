// Regras de negócio do Adiantamento (independentes de HTTP).
// Banco: Postgres. As funções que usam o banco recebem "db": o banco (pg) ou, dentro de transação, o "t".

export class RuleError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const hoje = () => new Date().toISOString().slice(0, 10);
export const brDate = (s) => (isDate(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
export const brMoney = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Lista de ids para usar em "IN (...)": só inteiros positivos; vazia vira "0" (não casa com nada). */
export const ids = (xs) => xs.map(Number).filter((n) => Number.isInteger(n) && n > 0).join(',') || '0';
export const codigo = (id) => `ADT-${String(id).padStart(5, '0')}`;

export function parseValor(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  const s = String(v ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Quantidade de diárias entre início e fim, incluindo os dois extremos (ex.: 06/12 a 12/12 = 7). */
export function diasEntre(inicio, fim) {
  return Math.round((Date.parse(fim) - Date.parse(inicio)) / 86400000) + 1;
}

/** Sábado da mesma semana do início (ou o próprio dia, se início já for sábado). */
export function proximoSabado(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const add = (6 - d.getUTCDay() + 7) % 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}

/** Domingo da semana de uma data (para o líder montar o período Domingo→Sábado). */
export function domingoDaSemana(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}

/** Soma (ou subtrai, com n negativo) dias a uma data ISO. */
export function addDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function config(db) {
  const r = await db.all('SELECT chave, valor FROM adiantamento_config');
  const m = Object.fromEntries(r.map((x) => [x.chave, Number(x.valor) || 0]));
  return { valor_diaria: m.valor_diaria || 0, lavanderia: m.lavanderia || 0, telefonia: m.telefonia || 0, vale_alimentacao: m.vale_alimentacao || 0 };
}

/** Total do adiantamento: auxílio (diárias × valor da diária) + lavanderia + telefonia + vale alimentação. */
export function totalDe(s) {
  const v = Number(s.auxilio_diario || 0) + Number(s.lavanderia || 0) + Number(s.telefonia || 0) + Number(s.vale_alimentacao || 0);
  return Math.round(v * 100) / 100;
}

export function log(db, solicId, user, acao, detalhe = '') {
  return db.run('INSERT INTO adiantamento_historico (solic_id, user_id, user_nome, acao, detalhe) VALUES (?, ?, ?, ?, ?)',
    solicId, user?.id ?? null, user?.name ?? 'sistema', acao, detalhe);
}
