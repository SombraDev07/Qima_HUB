// Leitor mínimo de planilha .xlsx (sem dependências): devolve as linhas da PRIMEIRA aba como listas de valores.
//   lerXlsx(buffer) → [[valor, valor, …], …]   (string, number, boolean ou null; células vazias viram null)
// Datas do Excel chegam como número (série do Excel); quem lê sabe qual coluna é data (veja serieParaData).
// Segurança: um .xlsx é um ZIP. Antes de descompactar, confere o tamanho declarado de cada parte e limita a saída
// do inflate, para uma "bomba de zip" (arquivo pequeno que vira gigabytes) não derrubar o servidor.
import zlib from 'node:zlib';

const MAX_PARTE = 40 * 1024 * 1024; // por arquivo dentro do ZIP
const MAX_TOTAL = 80 * 1024 * 1024; // soma do que for descompactado
const MAX_LINHAS = 50_000;
const MAX_COLUNAS = 60;

class ErroPlanilha extends Error {}
export { ErroPlanilha };

/** Partes do ZIP (lidas do diretório central): nome → { metodo, comp, tam, dados } */
function partesDoZip(b) {
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (b.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new ErroPlanilha('O arquivo não é um .xlsx válido.');
  const total = b.readUInt16LE(fim + 10);
  let p = b.readUInt32LE(fim + 16);
  const partes = new Map();
  for (let k = 0; k < total; k++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new ErroPlanilha('O arquivo não é um .xlsx válido.');
    const metodo = b.readUInt16LE(p + 10);
    const comp = b.readUInt32LE(p + 20);
    const tam = b.readUInt32LE(p + 24);
    const n = b.readUInt16LE(p + 28); const extra = b.readUInt16LE(p + 30); const coment = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const nome = b.toString('utf8', p + 46, p + 46 + n);
    partes.set(nome.replace(/^\//, ''), { metodo, comp, tam, local });
    p += 46 + n + extra + coment;
  }
  return partes;
}

function lerParte(b, partes, nome, gasto) {
  const pt = partes.get(nome);
  if (!pt) return null;
  if (pt.tam > MAX_PARTE || gasto.total + pt.tam > MAX_TOTAL) throw new ErroPlanilha('Planilha grande demais para ler.');
  if (pt.local + 30 > b.length || b.readUInt32LE(pt.local) !== 0x04034b50) throw new ErroPlanilha('O arquivo não é um .xlsx válido.');
  const inicio = pt.local + 30 + b.readUInt16LE(pt.local + 26) + b.readUInt16LE(pt.local + 28);
  const dados = b.subarray(inicio, inicio + pt.comp);
  let saida;
  if (pt.metodo === 0) saida = dados;
  else if (pt.metodo === 8) {
    try { saida = zlib.inflateRawSync(dados, { maxOutputLength: Math.max(pt.tam, 1) }); } catch { throw new ErroPlanilha('Planilha corrompida ou grande demais para ler.'); }
  } else throw new ErroPlanilha('Compactação da planilha não suportada.');
  gasto.total += saida.length;
  return saida.toString('utf8');
}

const entidades = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : entidades[e.toLowerCase()]));
const textoDe = (xml) => desescapar([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

/** "AB12" → 27 (coluna base 0) */
function colunaDe(ref) {
  const letras = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  let n = 0;
  for (const c of letras) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function lerXlsx(buffer, { maxLinhas = MAX_LINHAS } = {}) {
  maxLinhas = Math.min(maxLinhas, 300_000);
  const partes = partesDoZip(buffer);
  const gasto = { total: 0 };
  // primeira aba: workbook.xml → id da relação → caminho da aba
  const wb = lerParte(buffer, partes, 'xl/workbook.xml', gasto);
  if (!wb) throw new ErroPlanilha('O arquivo não é uma planilha Excel (.xlsx).');
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  const rels = lerParte(buffer, partes, 'xl/_rels/workbook.xml.rels', gasto) || '';
  let alvo = 'worksheets/sheet1.xml';
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    if (rid && m[0].includes(`Id="${rid}"`)) { alvo = /Target="([^"]+)"/.exec(m[0])?.[1] || alvo; break; }
  }
  const caminho = alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}`;
  const aba = lerParte(buffer, partes, caminho, gasto);
  if (!aba) throw new ErroPlanilha('A planilha não tem aba para ler.');

  const sst = lerParte(buffer, partes, 'xl/sharedStrings.xml', gasto);
  const compartilhadas = sst ? [...sst.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1])) : [];

  const linhas = [];
  for (const mr of aba.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    if (linhas.length >= maxLinhas) throw new ErroPlanilha(`A planilha tem mais de ${maxLinhas.toLocaleString('pt-BR')} linhas.`);
    const linha = [];
    for (const mc of (mr[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = mc[1]; const corpo = mc[2] || '';
      const col = colunaDe(/\br="([A-Z]+)\d*"/.exec(attrs)?.[1] || String.fromCharCode(65 + linha.length));
      if (col >= MAX_COLUNAS) continue;
      const tipo = /\bt="([^"]+)"/.exec(attrs)?.[1] || 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
      let valor = null;
      if (tipo === 's') valor = compartilhadas[Number(v)] ?? null;
      else if (tipo === 'inlineStr') valor = textoDe(corpo);
      else if (tipo === 'str' || tipo === 'e' || tipo === 'd') valor = v != null ? desescapar(v) : null;
      else if (tipo === 'b') valor = v === '1';
      else if (v != null && v !== '') valor = Number(v);
      linha[col] = valor;
    }
    linhas.push(Array.from({ length: linha.length }, (_, i) => linha[i] ?? null));
  }
  return linhas;
}

/** Série do Excel (dias desde 1899-12-30) → "AAAA-MM-DD" */
export function serieParaData(n) {
  if (!Number.isFinite(n) || n < 1 || n > 2_958_465) return null;
  return new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 10);
}
