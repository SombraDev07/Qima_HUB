// Regras de negócio do sistema Solicitações.

export class RuleError extends Error {
  constructor(msg, status = 400, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const hoje = () => new Date().toISOString().slice(0, 10);
export const txt = (v, max = 2000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
export const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
export const codigoPedido = (id) => `SOL-${String(id).padStart(4, '0')}`;
export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

export const TIPOS = { exclusao: 'Exclusão de cargas', insercao: 'Inserção de dados', acumulado: 'Acumulado' };
export const SUBTIPOS = { insercao: 'Inserção', correcao: 'Correção' };
export const STATUS = { pendente: 'Pendente', analise: 'Em análise', correcao: 'Aguardando correção', feito: 'Feito', cancelado: 'Cancelado' };
export const EDITAVEIS = ['pendente', 'correcao'];
export const VALOR_MAX = 200_000_000;
export const VALOR_AVISO = 50_000_000;

export const tipoLabel = (p) => `${TIPOS[p.tipo] || p.tipo}${p.subtipo ? ` · ${SUBTIPOS[p.subtipo]}` : ''}`;
export const precisaAnexo = (tipo, subtipo) => tipo === 'insercao' || (tipo === 'acumulado' && subtipo === 'insercao');

export function cpfValido(d) {
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
export function cnpjValido(d) {
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
export const fmtDoc = (d) => (d?.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  : d?.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d || '');

// ------------------------------------------------------------------ Acumulado · Inserção → importação no QIMA One
// A planilha do solicitante segue o modelo do QIMA One, nesta ordem de colunas. O HUB confere e gera o CSV
// que o "Importar" dos Dados acumulados aceita: UTF-8, separador ";", título na 1ª linha, até 5 MB.
export const QIMA_COLUNAS = ['Accumulated date', 'CNPJ/CPF', 'City', 'PDR name', 'Positive', 'Declared', 'Negative', 'Participant'];
/** Os mesmos nomes, em português (como aparecem na tela). */
export const QIMA_COLUNAS_PT = ['Data acumulada', 'CNPJ/CPF', 'Cidade', 'Nome do PDR', 'Positiva', 'Declarada', 'Negativa', 'Participante'];
const QIMA_TITULO = [/data|date/, /cnpj|cpf|documento|tax ?id/, /cidade|city/, /nome|name|pdr/, /posit/, /declar/, /negat/, /partic/];
const QIMA_MAX_CSV = 5 * 1024 * 1024;
const QIMA_MAX_LINHAS = 20_000;
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const MESES = { jan: 1, fev: 2, feb: 2, mar: 3, abr: 4, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, set: 9, sep: 9, out: 10, oct: 10, nov: 11, dez: 12, dec: 12 };
const vazia = (l) => !l || l.every((c) => c == null || String(c).trim() === '');

/** Data da célula: número do Excel, "DD/MM/AAAA" ou "AAAA-MM-DD" → "AAAA-MM-DD" (ou null). */
function dataCelula(v) {
  if (typeof v === 'number') {
    if (!(v >= 1 && v < 2_958_466)) return null;
    return new Date(Math.round((v - 25569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const t = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  let iso = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  // "30-nov.-2026" / "30 nov 2026" (exportação do QIMA One)
  m = /^(\d{1,2})[\s/-]+([a-zç]{3})[a-zç]*\.?[\s/-]+(\d{4})/i.exec(normal(t));
  if (!iso && m && MESES[m[2]]) iso = `${m[3]}-${String(MESES[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Valor: número da célula ou texto "1234", "1234.50", "1234,5", "1.234,50", "1,234.50" → número ≥ 0 (ou NaN). */
function valorCelula(v) {
  if (typeof v === 'number') return v;
  let t = String(v ?? '').trim().replace(/\s/g, '');
  if (!t) return NaN;
  if (!/^\d[\d.,]*$/.test(t)) return NaN; // sem sinal, sem letra
  const virgulas = (t.match(/,/g) || []).length;
  const pontos = (t.match(/\./g) || []).length;
  if (virgulas && pontos) {
    // os dois: o que vem por último é o decimal (1.234,50 · 1,234.50)
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    t = t.split(dec === ',' ? '.' : ',').join('').replace(dec, '.');
  } else if (virgulas) {
    t = virgulas === 1 ? t.replace(',', '.') : t.replace(/,/g, ''); // 1234,5 · 1,234,567
  } else if (pontos > 1) {
    t = t.replace(/\./g, ''); // 1.234.567 (só milhar)
  }
  if ((t.match(/\./g) || []).length > 1) return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

const textoCsv = (v) => String(v ?? '').replace(/[\r\n;"]+/g, ' ').replace(/^[=+\-@\t]+/, '').trim();
const dataBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const num2 = (n) => (Math.round(n * 100) / 100).toFixed(2);

/**
 * Confere a planilha do Acumulado · Inserção (linhas já lidas do .xlsx) e monta o CSV do QIMA One.
 * Devolve { linhas, erros, avisos, csv }. Erros impedem o envio; avisos pedem confirmação.
 * periodo (opcional): { inicial, final } do pedido — data fora dele vira aviso.
 */
export function planilhaQima(tabela, periodo = {}) {
  const erros = []; const avisos = [];
  const comDados = (tabela || []).map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => !vazia(l));
  if (!comDados.length) return { linhas: [], erros: ['A planilha está vazia.'], avisos, csv: null };

  // 1ª linha preenchida: o título do modelo (se a 1ª coluna já for uma data, a planilha veio sem título)
  let inicio = 0;
  let col = [0, 1, 2, 3, 4, 5, 6, 7];
  const titulo = comDados[0].l;
  if (!dataCelula(titulo[0])) {
    // cada coluna pelo nome (Accumulated date / Data acumulada, City / Cidade, Positive / Positiva…), em qualquer ordem
    const cab = (titulo || []).map(normal);
    const usadas = new Set();
    col = QIMA_TITULO.map((re) => { const i = cab.findIndex((h, j) => !usadas.has(j) && re.test(h)); if (i >= 0) usadas.add(i); return i; });
    const fora = col.map((i, k) => (i >= 0 ? null : `falta a coluna "${QIMA_COLUNAS[k]}" (${QIMA_COLUNAS_PT[k]})`)).filter(Boolean);
    if (fora.length) {
      return { linhas: [], avisos, csv: null, erros: [`A planilha não segue o modelo do QIMA One. Colunas: ${QIMA_COLUNAS_PT.join(' · ')} (o título pode estar em inglês ou em português).`, ...fora.slice(0, 4)] };
    }
    inicio = 1;
  }
  const dados = comDados.slice(inicio);
  if (!dados.length) return { linhas: [], erros: ['A planilha só tem o título, sem linhas de dados.'], avisos, csv: null };
  if (dados.length > QIMA_MAX_LINHAS) return { linhas: [], erros: [`No máximo ${QIMA_MAX_LINHAS.toLocaleString('pt-BR')} linhas por planilha.`], avisos, csv: null };

  const linhas = []; const todas = [];
  for (const { l: bruta, n } of dados) {
    const l = col.map((i) => bruta[i]);
    const problemas = [];
    const data = dataCelula(l[0]);
    if (!data) problemas.push('data inválida (use DD/MM/AAAA)');
    const doc = soDigitos(l[1]);
    if (!doc) problemas.push('falta o CNPJ/CPF');
    else if (!(doc.length === 11 ? cpfValido(doc) : doc.length === 14 ? cnpjValido(doc) : false)) problemas.push(doc.length === 11 ? 'CPF inválido' : doc.length === 14 ? 'CNPJ inválido' : 'CNPJ/CPF com número de dígitos errado');
    const cidade = textoCsv(l[2]);
    if (!cidade) problemas.push('falta a cidade');
    const nome = textoCsv(l[3]);
    const v = {};
    for (const [i, k] of [[4, 'positive'], [5, 'declared'], [6, 'negative'], [7, 'participant']]) {
      v[k] = valorCelula(l[i]);
      if (!Number.isFinite(v[k]) || v[k] < 0) problemas.push(`${QIMA_COLUNAS_PT[i]} inválido (só número, sem sinal)`);
      else if (v[k] > VALOR_MAX) problemas.push(`${QIMA_COLUNAS_PT[i]} acima do máximo`);
    }
    // todas as linhas, mesmo com problema, para a tabela da tela (a pessoa corrige ali)
    todas.push({ n, data: data || '', doc, cidade, nome: nome || '', ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number.isFinite(x) ? x : null])), problemas });
    if (problemas.length) { erros.push(`Linha ${n}: ${problemas.join(', ')}.`); continue; }
    linhas.push({ n, data, doc, cidade, nome: nome || null, ...v });
  }

  // avisos: repetidas na própria planilha e datas fora do período informado no pedido
  const chaves = new Map();
  for (const x of linhas) {
    const k = `${x.data}|${x.doc}|${normal(x.cidade)}`;
    if (chaves.has(k)) avisos.push(`Linhas ${chaves.get(k)} e ${x.n} repetem a mesma data, CNPJ/CPF e cidade.`);
    else chaves.set(k, x.n);
  }
  if (periodo.inicial && periodo.final) {
    const fora = linhas.filter((x) => x.data < periodo.inicial || x.data > periodo.final);
    if (fora.length) avisos.push(`${fora.length} linha(s) com data fora do período informado (${dataBr(periodo.inicial)} a ${dataBr(periodo.final)}), ex.: linha ${fora[0].n} (${dataBr(fora[0].data)}).`);
  }

  if (erros.length) return { linhas, todas, erros, avisos: avisos.slice(0, 5), csv: null };
  const csv = [QIMA_COLUNAS.join(';'), ...linhas.map((x) => [dataBr(x.data), fmtDoc(x.doc), x.cidade, x.nome || '',
    num2(x.positive), num2(x.declared), num2(x.negative), num2(x.participant)].join(';'))].join('\r\n') + '\r\n';
  if (Buffer.byteLength(csv, 'utf8') > QIMA_MAX_CSV) return { linhas, todas, erros: ['O CSV passaria de 5 MB (limite do QIMA One). Divida a planilha.'], avisos, csv: null };
  return { linhas, todas, erros, avisos: avisos.slice(0, 5), csv };
}

// ------------------------------------------------------------------ base de acumulados (planilha que a Central sobe)
// A Central exporta os Dados acumulados do QIMA One e sobe no HUB; cada carga substitui a base inteira.
// As colunas são achadas pelo título (PT ou EN), em qualquer ordem. Por PDR (CNPJ/CPF + cidade) e data fica uma linha:
// a Valid; sem Valid, a importada por último (ou a última da planilha).
const BASE_COLUNAS = {
  data: /^(data acumulada|accumulated ?date|data)$/, doc: /cnpj|cpf|tax ?id|documento/, cidade: /^(cidade|city)$/,
  nome: /^(nome do pdr|pdr ?name|nome|name)$/, status: /^(status|validation ?status|status de validacao)$/,
  positive: /^posit/, declared: /^declar/, negative: /^negat/, participant: /^partic/, importado: /^(importado em|imported ?at|data de importacao)$/,
};
const BASE_OBRIGATORIAS = ['data', 'doc', 'cidade', 'positive', 'declared', 'negative', 'participant'];
export const BASE_MAX_LINHAS = 300_000;
export const CAMPOS_ACUM = [['positive', 'Positive'], ['declared', 'Declared'], ['negative', 'Negative'], ['participant', 'Participant']];
const CAMPOS_ACUM_PT = [['positive', 'Positiva'], ['declared', 'Declarada'], ['negative', 'Negativa'], ['participant', 'Participante']];
export const chavePdr = (doc, cidade) => `${doc}|${normal(cidade)}`;

/** CSV (";", "," ou tab, com aspas) → linhas de células. */
export function lerCsvTabela(buf) {
  let t = buf.toString('utf8');
  if (t.includes('�')) t = buf.toString('latin1'); // exportado em ANSI
  t = t.replace(/^﻿/, '');
  const nl = t.indexOf('\n');
  const primeira = nl < 0 ? t : t.slice(0, nl);
  const sep = [';', '\t', ','].map((s) => [s, primeira.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const linhas = []; let linha = []; let cel = ''; let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; } else if (c === '"') aspas = false; else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(cel); cel = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(cel); cel = ''; linhas.push(linha); linha = [];
      if (linhas.length > BASE_MAX_LINHAS + 5) throw new RuleError(`A planilha tem mais de ${BASE_MAX_LINHAS.toLocaleString('pt-BR')} linhas.`);
    } else cel += c;
  }
  if (cel || linha.length) { linha.push(cel); linhas.push(linha); }
  return linhas;
}

/** Monta a base a partir das linhas lidas. Devolve { linhas, ignoradas, exemplos, pdrs } ou lança RuleError. */
export function baseDaPlanilha(tabela) {
  const iCab = (tabela || []).slice(0, 10).findIndex((l) => {
    const h = (l || []).map(normal);
    return ['data', 'doc', 'positive'].every((k) => h.some((x) => BASE_COLUNAS[k].test(x)));
  });
  if (iCab < 0) throw new RuleError('Não achei o título das colunas. A planilha precisa ter, pelo menos: data acumulada, CNPJ/CPF, cidade, positivo, declarado, negativo e participante.');
  const cab = tabela[iCab].map(normal);
  const idx = {};
  for (const [k, re] of Object.entries(BASE_COLUNAS)) idx[k] = cab.findIndex((h) => re.test(h));
  const faltam = BASE_OBRIGATORIAS.filter((k) => idx[k] < 0);
  if (faltam.length) throw new RuleError(`Faltam colunas na planilha: ${faltam.join(', ')}.`);

  const escolhidas = new Map(); let ignoradas = 0; const exemplos = [];
  const quando = (v) => (typeof v === 'number' ? v : Date.parse(String(v ?? '').replace(/(\d{1,2})\/(\d{1,2})\/(\d{4})/, '$3-$2-$1')) || 0);
  tabela.slice(iCab + 1).forEach((l, j) => {
    if (vazia(l)) return;
    const data = dataCelula(l[idx.data]);
    const doc = soDigitos(l[idx.doc]).slice(0, 14);
    const cidade = String(l[idx.cidade] ?? '').trim().slice(0, 120);
    const v = Object.fromEntries(CAMPOS_ACUM.map(([k]) => [k, valorCelula(l[idx[k]])]));
    if (!data || !(doc.length === 11 || doc.length === 14) || !cidade || Object.values(v).some((x) => !Number.isFinite(x))) {
      ignoradas++;
      if (exemplos.length < 5) exemplos.push(iCab + j + 2);
      return;
    }
    const x = { data, doc, cidade, nome: String(idx.nome >= 0 ? l[idx.nome] ?? '' : '').trim().slice(0, 200) || null,
      status: idx.status >= 0 ? String(l[idx.status] ?? '').trim().toUpperCase().slice(0, 20) : '', ordem: j,
      quando: idx.importado >= 0 ? quando(l[idx.importado]) : 0, ...v };
    const k = `${chavePdr(doc, cidade)}|${data}`;
    const atual = escolhidas.get(k);
    const valida = (y) => /^(SUCCESS|VALID)/.test(y.status);
    if (!atual || (valida(x) && !valida(atual)) || (valida(x) === valida(atual) && (x.quando > atual.quando || (x.quando === atual.quando && x.ordem > atual.ordem)))) escolhidas.set(k, x);
  });
  const linhas = [...escolhidas.values()];
  if (!linhas.length) throw new RuleError('A planilha não tem nenhuma linha válida de acumulado.');
  return { linhas, ignoradas, exemplos, pdrs: new Set(linhas.map((x) => chavePdr(x.doc, x.cidade))).size };
}

/** Crescimento acima disto, em qualquer campo, em relação ao último registro da base antes da data: alerta. */
export const SALTO_ACUM = 3_000_000;
/** Hoje no horário de Brasília (AAAA-MM-DD). */
export const hojeBr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/**
 * Confere as linhas do solicitante contra a base e entre elas mesmas.
 * linhas: [{ i, data, doc, cidade, positive, … }] (i = posição na tabela, 0…) · base: Map chavePdr → [{ data, positive, … }] em ordem de data.
 * VERMELHO (não envia): data depois de hoje; ano anterior ao atual; valor menor que o do registro anterior (base ou própria
 *   tabela); valor maior que o do registro seguinte na base. Ex.: base 22/08 = 700 e 26/08 = 900 → 23/08 a 25/08 entre 700 e 900.
 * FORA DA BASE (CNPJ/CPF ou cidade): aparece em vermelho na tela, mas envia com observação (a Central vê a justificativa).
 * ALERTA (envia com observação): crescimento acima de SALTO_ACUM sobre o último registro da base.
 */
export function conferirAcumulado(linhas, base, { comBase = true, hoje = hojeBr() } = {}) {
  // cidades de cada CNPJ/CPF na base (para dizer se faltou o documento ou só a cidade)
  const cidadesPorDoc = new Map();
  for (const [k, xs] of base) { const doc = k.split('|')[0]; if (!cidadesPorDoc.has(doc)) cidadesPorDoc.set(doc, []); cidadesPorDoc.get(doc).push(xs[0]?.cidade || k.split('|')[1]); }
  const porPdr = new Map();
  for (const l of linhas) { const k = chavePdr(l.doc, l.cidade); if (!porPdr.has(k)) porPdr.set(k, []); porPdr.get(k).push(l); }
  const vals = (x) => Object.fromEntries(CAMPOS_ACUM.map(([c]) => [c, Number(x[c])]));
  const ano = Number(hoje.slice(0, 4));
  const res = new Map();
  for (const [k, ls] of porPdr) {
    const doPdr = base.get(k) || [];
    const ordenadas = [...ls].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.i - b.i));
    ordenadas.forEach((l, j) => {
      const semDoc = comBase && !cidadesPorDoc.has(l.doc);
      const r = { i: l.i, sem_base: comBase && !doPdr.length, sem_doc: semDoc, sem_cidade: comBase && !semDoc && !doPdr.length,
        cidades_doc: comBase && !semDoc && !doPdr.length ? cidadesPorDoc.get(l.doc) : undefined,
        data_futura: l.data > hoje, ano_anterior: Number(l.data.slice(0, 4)) < ano,
        menor_base: {}, maior_base: {}, menor_planilha: {}, salto: {},
        base_anterior: null, base_posterior: null, planilha_anterior: null, mesma_data_base: doPdr.some((x) => x.data === l.data) };
      const ant = doPdr.filter((x) => x.data < l.data).at(-1);
      const pos = doPdr.find((x) => x.data > l.data);
      if (ant) {
        r.base_anterior = { data: ant.data, ...vals(ant) };
        for (const [c] of CAMPOS_ACUM) {
          if (l[c] < Number(ant[c])) r.menor_base[c] = Number(ant[c]);
          else if (l[c] - Number(ant[c]) > SALTO_ACUM) r.salto[c] = Number(ant[c]);
        }
      }
      if (pos) {
        r.base_posterior = { data: pos.data, ...vals(pos) };
        for (const [c] of CAMPOS_ACUM) if (l[c] > Number(pos[c])) r.maior_base[c] = Number(pos[c]);
      }
      const antP = ordenadas.slice(0, j).filter((x) => x.data < l.data).at(-1);
      if (antP) {
        r.planilha_anterior = { i: antP.i, data: antP.data };
        for (const [c] of CAMPOS_ACUM) if (l[c] < antP[c]) r.menor_planilha[c] = antP[c];
      }
      const tem = (o) => Object.keys(o).length > 0;
      r.menor = tem(r.menor_base) || tem(r.menor_planilha);
      r.vermelho = r.data_futura || r.ano_anterior || r.menor || tem(r.maior_base);
      r.alerta = r.sem_base || tem(r.salto);
      r.precisa_obs = r.alerta;
      res.set(l.i, r);
    });
  }
  return linhas.map((l) => res.get(l.i));
}

const nB = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** O que deixa a linha em vermelho (impede o envio). */
export function fraseVermelho(r, l) {
  const partes = [];
  if (r.data_futura) partes.push('data depois de hoje');
  if (r.ano_anterior) partes.push('ano anterior ao atual');
  for (const [c, rot] of CAMPOS_ACUM_PT) {
    if (c in r.menor_base) partes.push(`${rot} ${nB(l[c])} menor que a base em ${dataBr(r.base_anterior.data)} (${nB(r.menor_base[c])})`);
    else if (c in r.menor_planilha) partes.push(`${rot} ${nB(l[c])} menor que a linha ${r.planilha_anterior.i + 1} (${dataBr(r.planilha_anterior.data)}: ${nB(r.menor_planilha[c])})`);
    if (c in r.maior_base) partes.push(`${rot} ${nB(l[c])} maior que a base em ${dataBr(r.base_posterior.data)} (${nB(r.maior_base[c])}), data seguinte`);
  }
  return `Linha ${l.i + 1} (${dataBr(l.data)}): ${partes.join('; ')}.`;
}
/** O que exige observação: fora da base ou crescimento acima de 3 milhões. */
export function fraseAlerta(r, l) {
  const partes = [];
  if (r.sem_doc) partes.push(`CNPJ/CPF ${fmtDoc(l.doc)} não está na base de acumulados`);
  else if (r.sem_cidade) partes.push(`a cidade "${l.cidade}" não está na base para o CNPJ/CPF ${fmtDoc(l.doc)} (na base: ${r.cidades_doc.join(', ')})`);
  for (const [c, rot] of CAMPOS_ACUM_PT) {
    if (c in r.salto) partes.push(`${rot} cresceu ${nB(l[c] - r.salto[c])} sobre a base em ${dataBr(r.base_anterior.data)} (${nB(r.salto[c])} → ${nB(l[c])})`);
  }
  return `Linha ${l.i + 1} (${dataBr(l.data)}): ${partes.join('; ')}.`;
}

// ------------------------------------------------------------------ relatório da importação no QIMA One
// Regras (combinadas com a Central):
//   1) por PDR e data, vale a linha Valid (no QIMA One: SUCCESS); sem Valid, a importada por último;
//   2) o acumulado só cresce: cada campo tem de ser igual ou maior que o da data anterior (senão é ERRO);
//   3) salto de FATOR_SALTO× ou mais em relação à data anterior é AVISO (provável erro de digitação).
export const FATOR_SALTO = 10;
// Total não entra: ele é a soma dos quatro, então um Total menor sempre aparece também num dos campos.
const QIMA_CAMPOS = [['positive', 'Positivo'], ['declared', 'Declarado'], ['negative', 'Negativo'], ['participant', 'Participante']];
const STATUS_QIMA = { SUCCESS: 'valid', VALID: 'valid', DUPLICATE: 'duplicate', ATTENTION: 'attention' };

/** Linha que veio do QIMA One (pela extensão): só os campos usados, com tipos conferidos. */
export function linhaDoQima(x) {
  if (!x || typeof x !== 'object') return null;
  const data = typeof x.accumulatedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.accumulatedDate) ? x.accumulatedDate : null;
  const doc = soDigitos(x.taxId).slice(0, 14);
  if (!data || !doc) return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    data, doc, cidade: String(x.city ?? '').slice(0, 120), nome: String(x.pdrName ?? '').slice(0, 200) || null,
    status: String(x.validationStatus ?? '').toUpperCase().slice(0, 20), importado_em: String(x.importedAt ?? '').slice(0, 40),
    positive: n(x.positive), declared: n(x.declared), negative: n(x.negative), participant: n(x.participant), total: n(x.total),
  };
}

/**
 * planilha: linhas do planilhaQima (o que foi enviado) · importadas: linhas criadas por esta importação no QIMA One ·
 * historico: todas as linhas dos PDRs da planilha no QIMA One (já incluindo as importadas).
 * Nome e cidade do PDR vêm do cadastro do QIMA One (a planilha pode ter acento quebrado ou cidade em minúsculas).
 */
export function relatorioQima({ planilha, importadas, historico, avisoPrevia = null }) {
  const chavePdr = (doc, cidade) => `${doc}|${normal(cidade)}`;
  const contagem = { enviadas: planilha.length, importadas: importadas.length, valid: 0, duplicate: 0, attention: 0, outras: 0 };
  for (const x of importadas) contagem[STATUS_QIMA[x.status] || 'outras'] += 1;
  // linhas da planilha que não aparecem no QIMA One depois de importar (sem PDR correspondente, ou mais de um)
  const chegou = new Set(importadas.map((x) => `${x.data}|${x.doc}`));
  const naoEncontradas = planilha.filter((l) => !chegou.has(`${l.data}|${l.doc}`))
    .map((l) => ({ n: l.n, data: l.data, doc: l.doc, cidade: l.cidade, nome: l.nome }));

  const pdrs = [];
  const enviadosPorPdr = new Map();
  for (const l of planilha) {
    const k = chavePdr(l.doc, l.cidade);
    if (!enviadosPorPdr.has(k)) enviadosPorPdr.set(k, { doc: l.doc, cidade: l.cidade, nome: l.nome, datas: new Set() });
    enviadosPorPdr.get(k).datas.add(l.data);
  }
  for (const [k, info] of enviadosPorPdr) {
    const doPdr = historico.filter((x) => chavePdr(x.doc, x.cidade) === k);
    if (!doPdr.length) continue; // PDR não encontrado: já está em "não entraram"
    const novas = importadas.filter((x) => chavePdr(x.doc, x.cidade) === k);
    const porData = new Map();
    for (const x of doPdr) { if (!porData.has(x.data)) porData.set(x.data, []); porData.get(x.data).push(x); }
    const datas = [...porData.keys()].sort();
    const vale = (d) => {
      const a = porData.get(d);
      return a.find((x) => STATUS_QIMA[x.status] === 'valid') || [...a].sort((p, q) => (p.importado_em < q.importado_em ? 1 : -1))[0];
    };
    const erros = []; const saltos = [];
    for (let i = 1; i < datas.length; i++) {
      // só o que toca as datas enviadas nesta planilha (a data enviada ou a seguinte a ela)
      if (!info.datas.has(datas[i]) && !info.datas.has(datas[i - 1])) continue;
      const ant = vale(datas[i - 1]); const at = vale(datas[i]);
      for (const [c, rotulo] of QIMA_CAMPOS) {
        if (at[c] < ant[c]) erros.push({ data: datas[i], campo: rotulo, valor: at[c], data_anterior: datas[i - 1], anterior: ant[c] });
        else if (ant[c] > 0 && at[c] >= ant[c] * FATOR_SALTO) saltos.push({ data: datas[i], campo: rotulo, valor: at[c], data_anterior: datas[i - 1], anterior: ant[c], vezes: Math.round(at[c] / ant[c]) });
      }
    }
    const comNome = doPdr.find((x) => x.nome) || {};
    const datasCom = (st) => [...new Set(novas.filter((x) => STATUS_QIMA[x.status] === st).map((x) => x.data))].sort();
    pdrs.push({
      doc: info.doc, cidade: doPdr[0].cidade || info.cidade, nome: comNome.nome || info.nome, datas_no_qima: datas.length,
      erros, saltos, duplicadas: datasCom('duplicate'), atencao: datasCom('attention'), validas: datasCom('valid'),
    });
  }
  const totalErros = pdrs.reduce((s, p) => s + p.erros.length, 0);
  const totalSaltos = pdrs.reduce((s, p) => s + p.saltos.length, 0);
  return { gerado_em: new Date().toISOString(), aviso_previa: avisoPrevia, contagem, nao_encontradas: naoEncontradas, pdrs, total_erros: totalErros, total_saltos: totalSaltos, fator_salto: FATOR_SALTO };
}

const nBr = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const MINUSCULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
/** "lucas do rio verde" → "Lucas do Rio Verde" */
const titulo = (s) => String(s || '').toLowerCase().split(/\s+/).filter(Boolean)
  .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
/** "19/11, 20/11 e 21/11/2026" (o ano aparece só no fim quando é o mesmo) */
function listaDatas(datas) {
  if (!datas.length) return '';
  const mesmoAno = datas.every((d) => d.slice(0, 4) === datas[0].slice(0, 4));
  const curtas = datas.map((d, i) => (mesmoAno && i < datas.length - 1 ? dBr(d).slice(0, 5) : dBr(d)));
  return curtas.length === 1 ? curtas[0] : `${curtas.slice(0, -1).join(', ')} e ${curtas.at(-1)}`;
}

/** Texto do relatório (conversa e e-mail): resumo, linhas que não entraram e, por PDR, inferiores, saltos, atenção e duplicadas. */
export function textoRelatorio(rel) {
  const c = rel.contagem;
  const partes = [c.valid && plural(c.valid, 'válida', 'válidas'), plural(c.duplicate, 'duplicada', 'duplicadas'),
    plural(rel.total_erros, 'inferior', 'inferiores'), `${c.attention} em atenção`, c.outras && plural(c.outras, 'outra', 'outras')].filter(Boolean);
  const blocos = [`Importação no QIMA One concluída: ${c.importadas}/${c.enviadas} (${partes.join(' / ')})`];

  if (rel.nao_encontradas.length) {
    blocos.push(['🟠 Não entraram no QIMA One — CNPJ/CPF e cidade sem PDR correspondente',
      ...rel.nao_encontradas.slice(0, 30).map((l) => `• Linha ${l.n} · ${fmtDoc(l.doc)} · ${titulo(l.cidade)} · ${dBr(l.data)}${l.nome ? ` · ${l.nome}` : ''}`),
      ...(rel.nao_encontradas.length > 30 ? [`• … e mais ${rel.nao_encontradas.length - 30} linha(s)`] : [])].join('\n'));
  }
  for (const p of rel.pdrs) {
    const secoes = [];
    if (p.erros.length) {
      secoes.push(['🔴 Valor menor que o acumulado anterior',
        ...p.erros.map((x) => `• ${x.campo} (${dBr(x.data)}): ${nBr(x.valor)} — inferior ao valor de ${dBr(x.data_anterior)} (${nBr(x.anterior)}).`)].join('\n'));
    }
    if (p.saltos.length) {
      secoes.push([`🟡 Salto de ${rel.fator_salto}× ou mais — confira a digitação`,
        ...p.saltos.map((x) => `• ${x.campo} (${dBr(x.data)}): ${nBr(x.valor)} — ${x.vezes}× o valor de ${dBr(x.data_anterior)} (${nBr(x.anterior)}).`)].join('\n'));
    }
    if (p.atencao?.length) secoes.push(`🟣 Em atenção no QIMA One\n• ${listaDatas(p.atencao)}`);
    if (p.duplicadas?.length) secoes.push(`⚪ Duplicadas — essas datas já existiam no QIMA One\n• ${listaDatas(p.duplicadas)}`);
    if (!secoes.length) continue;
    blocos.push([`${p.nome || 'PDR'} · ${fmtDoc(p.doc)} · ${titulo(p.cidade)}`, ...secoes].join('\n\n'));
  }
  if (!rel.total_erros && !rel.total_saltos && !rel.nao_encontradas.length) {
    blocos.push('✅ Sequência do acumulado conferida: nenhum valor menor que o anterior e nenhum salto grande.');
  }
  return blocos.join('\n\n────────────\n\n');
}

const inteiro = (v) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

/**
 * Confere as linhas do Acumulado · Correção.
 * Retorna { linhas, avisos } — erros bloqueiam (RuleError); avisos pedem confirmação.
 */
export function lerLinhas(entrada) {
  if (!Array.isArray(entrada) || !entrada.length) throw new RuleError('Inclua ao menos uma linha na tabela.');
  if (entrada.length > 500) throw new RuleError('No máximo 500 linhas por solicitação. Para mais, use Inserção com planilha.');
  const erros = [];
  const linhas = entrada.map((l, i) => {
    const n = i + 1;
    const cod = txt(l.cod_visita, 60);
    if (!cod) erros.push(`Linha ${n}: falta o código da visita.`);
    const doc = soDigitos(l.documento);
    if (doc && !(doc.length === 11 ? cpfValido(doc) : doc.length === 14 ? cnpjValido(doc) : false)) {
      erros.push(`Linha ${n}: ${doc.length === 11 ? 'CPF inválido' : doc.length === 14 ? 'CNPJ inválido' : 'CPF tem 11 dígitos e CNPJ tem 14'}.`);
    }
    if (l.data && !isDate(l.data)) erros.push(`Linha ${n}: data inválida.`);
    const v = {};
    for (const k of ['negativa', 'declarada', 'positiva', 'participante']) {
      v[k] = inteiro(l[k] ?? 0);
      if (!Number.isFinite(v[k]) || v[k] < 0) erros.push(`Linha ${n}: valor de ${k} inválido.`);
      else if (v[k] > VALOR_MAX) erros.push(`Linha ${n}: ${k} acima do máximo (200.000.000).`);
    }
    return { ordem: n, cod_visita: cod, documento: doc || null, data: l.data || null, ...v };
  });
  if (erros.length) throw new RuleError(erros.slice(0, 6).join(' ') + (erros.length > 6 ? ` (+${erros.length - 6})` : ''));

  const avisos = [];
  const vals = (l) => [l.negativa, l.declarada, l.positiva, l.participante];
  if (linhas.some((l) => vals(l).some((x) => x > VALOR_AVISO))) avisos.push('Há valor acima de 50 milhões.');
  const cods = linhas.map((l) => l.cod_visita.toLowerCase());
  if (new Set(cods).size !== cods.length) avisos.push('Código da visita repetido.');
  const chaves = linhas.map((l) => vals(l).join('|'));
  if (new Set(chaves).size !== chaves.length) avisos.push('Os valores da tecnologia se repetem em outra linha.');
  if (linhas.some((l) => { const [ng, dc, ps, pt] = vals(l); return (ng > 0 && (ng === dc || ng === ps || ng === pt)) || (dc > 0 && (dc === ps || dc === pt)) || (ps > 0 && ps === pt); })) {
    avisos.push('Valores repetidos na mesma linha.');
  }
  return { linhas, avisos };
}
