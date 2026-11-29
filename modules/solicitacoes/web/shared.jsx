// Peças comuns do sistema Solicitações: formulário, detalhe do pedido e conversa.
import { useEffect, useRef, useState } from 'react';
import { Paperclip, Download, Plus, Trash2, Send, RefreshCw, ClipboardPaste, FileSpreadsheet, MessageSquare, Database, AlertTriangle } from 'lucide-react';
import { Button, Empty, Field, Modal, fmtDate, fmtDateTime, norm, useConfirm, useToast } from '@hub';

export const TONS = { pendente: 'amarelo', analise: 'azul', correcao: 'laranja', feito: 'verde', cancelado: 'cinza' };
export const Status = ({ p }) => <span className={`sl-st sl-st-${TONS[p.status]}`}>{p.status_label}</span>;
export const numBr = (n) => (Number(n) || 0).toLocaleString('pt-BR');
const kb = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// ------------------------------------------------------------------ CPF / CNPJ
const so = (v) => String(v ?? '').replace(/\D/g, '');
export function mascaraDoc(v) {
  const d = so(v).slice(0, 14);
  if (d.length <= 11) return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}
function docValido(v) {
  const d = so(v);
  if (!d) return true;
  if (d.length === 11) {
    if (/^(\d)\1{10}$/.test(d)) return false;
    const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
  }
  if (d.length === 14) {
    if (/^(\d)\1{13}$/.test(d)) return false;
    const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = p.reduce((a, x, i) => a + x * Number(d[i]), 0) % 11; return r < 2 ? 0 : 11 - r; };
    return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
  }
  return false;
}

// ------------------------------------------------------------------ linhas da correção
const VALORES = [['negativa', 'Negativa'], ['declarada', 'Declarada'], ['positiva', 'Positiva'], ['participante', 'Participante']];
const linhaVazia = (data = '') => ({ k: Math.random().toString(36).slice(2), cod_visita: '', documento: '', data, negativa: 0, declarada: 0, positiva: 0, participante: 0 });
const MAX = 200_000_000;

/** "12/11/2026" ou "2026-11-12" → "2026-11-12" */
function dataIso(s) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const numero = (s) => Math.min(MAX, Number(so(s)) || 0);

function avisosLinhas(linhas) {
  const falta = []; const aviso = [];
  if (!linhas.length) falta.push('Falta incluir ao menos uma linha na tabela.');
  if (linhas.some((l) => !l.cod_visita.trim())) falta.push('Falta o código da visita em alguma linha.');
  if (linhas.some((l) => !docValido(l.documento))) falta.push('CPF/CNPJ inválido em alguma linha (CPF tem 11 dígitos, CNPJ tem 14).');
  const vals = (l) => VALORES.map(([k]) => Number(l[k]) || 0);
  if (linhas.some((l) => vals(l).some((x) => x > 50_000_000))) aviso.push('há valor acima de 50 milhões');
  const cods = linhas.map((l) => l.cod_visita.trim().toLowerCase()).filter(Boolean);
  if (new Set(cods).size !== cods.length) aviso.push('código da visita repetido');
  const ch = linhas.map((l) => vals(l).join('|'));
  if (new Set(ch).size !== ch.length) aviso.push('os valores da tecnologia se repetem em outra linha');
  if (linhas.some((l) => { const [a, b, c, d] = vals(l); return (a > 0 && (a === b || a === c || a === d)) || (b > 0 && (b === c || b === d)) || (c > 0 && c === d); })) aviso.push('valores repetidos na mesma linha');
  return { falta, aviso };
}

function ColarDialog({ onClose, onLinhas }) {
  const [t, setT] = useState('');
  const linhas = t.split(/\r?\n/).map((r) => r.split(/\t|;/)).filter((c) => c.join('').trim())
    .filter((c) => !/c[oó]digo/i.test(c[0] || ''))
    .map((c) => ({ ...linhaVazia(), cod_visita: (c[0] || '').trim(), documento: mascaraDoc(c[1]), data: dataIso(c[2]), negativa: numero(c[3]), declarada: numero(c[4]), positiva: numero(c[5]), participante: numero(c[6]) }));
  return (
    <Modal title="Colar linhas do Excel" onClose={onClose} wide
      footer={<><Button variant="outline" onClick={onClose}>Cancelar</Button><Button onClick={() => onLinhas(linhas)} disabled={!linhas.length}>Adicionar {linhas.length || ''} linha(s)</Button></>}>
      <p className="small muted sl-m0">Copie no Excel as colunas nesta ordem: <b>Código · CNPJ/CPF · Data · Negativa · Declarada · Positiva · Participante</b> e cole abaixo (Ctrl+V). A linha de título é ignorada.</p>
      <textarea className="sl-colar" rows={10} value={t} onChange={(e) => setT(e.target.value)} placeholder={'V-1001\t12.345.678/0001-95\t12/11/2026\t10\t250\t30\t5'} autoFocus />
    </Modal>
  );
}

function TabelaLinhas({ linhas, setLinhas }) {
  const [colar, setColar] = useState(false);
  const set = (i, k, v) => setLinhas((ls) => {
    const n = ls.map((l, j) => (j === i ? { ...l, [k]: v } : l));
    // data preenchida passa para as linhas de baixo que estão sem data (como no PowerApps)
    if (k === 'data' && v) for (let j = i + 1; j < n.length; j++) if (!n[j].data) n[j] = { ...n[j], data: v };
    return n;
  });
  const total = (k) => linhas.reduce((s, l) => s + (Number(l[k]) || 0), 0);
  return (
    <div className="sl-linhas">
      <div className="sl-scroll">
        <table className="table sl-table">
          <thead><tr><th>#</th><th>Código</th><th>CNPJ / CPF</th><th>Data</th>{VALORES.map(([, l]) => <th key={l} className="num">{l}</th>)}<th /></tr></thead>
          <tbody>
            {linhas.map((l, i) => (
              <tr key={l.k}>
                <td className="muted small">{i + 1}</td>
                <td><input value={l.cod_visita} onChange={(e) => set(i, 'cod_visita', e.target.value)} placeholder="Código" /></td>
                <td><input className={docValido(l.documento) ? '' : 'sl-invalido'} value={l.documento} onChange={(e) => set(i, 'documento', mascaraDoc(e.target.value))} placeholder="CPF ou CNPJ" inputMode="numeric" /></td>
                <td><input type="date" value={l.data} onChange={(e) => set(i, 'data', e.target.value)} /></td>
                {VALORES.map(([k]) => (
                  <td key={k}><input className="num" inputMode="numeric" value={l[k] ? numBr(l[k]) : ''} placeholder="0" onChange={(e) => set(i, k, numero(e.target.value))} /></td>
                ))}
                <td><button type="button" className="sl-x" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} title="Tirar linha"><Trash2 size={15} /></button></td>
              </tr>
            ))}
          </tbody>
          {linhas.length > 1 && <tfoot><tr><td colSpan={4} className="small muted">Total ({linhas.length} linhas)</td>{VALORES.map(([k]) => <td key={k} className="num small"><b>{numBr(total(k))}</b></td>)}<td /></tr></tfoot>}
        </table>
      </div>
      <div className="sl-linhas-acoes">
        <Button type="button" className="btn-sm" onClick={() => setLinhas((ls) => [...ls, linhaVazia(ls.at(-1)?.data || '')])}><Plus size={14} /> Adicionar linha</Button>
        <Button type="button" variant="outline" className="btn-sm" onClick={() => setColar(true)}><ClipboardPaste size={14} /> Colar do Excel</Button>
      </div>
      {colar && <ColarDialog onClose={() => setColar(false)} onLinhas={(ns) => { setLinhas((ls) => [...ls.filter((l) => l.cod_visita.trim()), ...ns]); setColar(false); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ linhas do Acumulado · Inserção (preenchidas pelo Excel)
// Mesmas colunas e ordem do modelo do QIMA One. A tabela é o que vale: ao enviar, o HUB gera a planilha a partir dela.
const ACUM_VALORES = [['positive', 'Positiva'], ['declared', 'Declarada'], ['negative', 'Negativa'], ['participant', 'Participante']];
/** Ordem das colunas da tabela (a mesma do modelo do QIMA One): usada para colar do Excel. */
const ACUM_COLS = ['data', 'doc', 'cidade', 'nome', ...ACUM_VALORES.map(([k]) => k)];
/** Hoje no horário de Brasília (AAAA-MM-DD). */
const hojeBr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
/** Data com problema: em branco, depois de hoje ou de ano anterior ao atual. */
function problemaData(d) {
  if (!d) return 'falta';
  const h = hojeBr();
  if (d > h) return 'futura';
  if (d.slice(0, 4) < h.slice(0, 4)) return 'ano';
  return '';
}
/** CPF/CNPJ colado do Excel sem os zeros da frente (célula de número): completa se assim ficar válido. */
function docColado(v) {
  let d = so(v);
  if (d.length > 0 && d.length < 11 && docValido(d.padStart(11, '0'))) d = d.padStart(11, '0');
  else if (d.length > 11 && d.length < 14 && docValido(d.padStart(14, '0'))) d = d.padStart(14, '0');
  return mascaraDoc(d);
}
const dec2 = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
/** "1.234,54", "1234,54", "1234.54", "1,234.54" → número (ou null se vazio / NaN se não der) */
function decimal(s) {
  let t = String(s ?? '').trim().replace(/\s/g, '');
  if (!t) return null;
  if (!/^\d[\d.,]*$/.test(t)) return NaN;
  const v = t.lastIndexOf(','); const p = t.lastIndexOf('.');
  if (v >= 0 && p >= 0) t = v > p ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (v >= 0) t = (t.match(/,/g).length > 1 ? t.replace(/,/g, '') : t.replace(',', '.'));
  else if (p >= 0 && (t.match(/\./g).length > 1 || t.length - p - 1 === 3)) t = t.replace(/\./g, '');
  return Number(t);
}
const acumVazia = (data = '') => ({ k: Math.random().toString(36).slice(2), data, doc: '', cidade: '', nome: '', positive: '', declared: '', negative: '', participant: '' });
const acumDaPlanilha = (l) => ({ ...acumVazia(), data: l.data || '', doc: mascaraDoc(l.doc), cidade: l.cidade || '', nome: l.nome || '',
  ...Object.fromEntries(ACUM_VALORES.map(([k]) => [k, dec2(l[k])])) });
const docOk = (v) => { const d = so(v); return (d.length === 11 || d.length === 14) && docValido(d); };
const valorOk = (v) => { const n = decimal(v); return n !== null && Number.isFinite(n) && n >= 0; };
/** Células com problema numa linha: { data, doc, cidade, positive… } */
const problemasAcum = (l) => ({ data: !!problemaData(l.data), doc: !docOk(l.doc), cidade: !String(l.cidade).trim(), ...Object.fromEntries(ACUM_VALORES.map(([k]) => [k, !valorOk(l[k])])) });
const acumEmBranco = (l) => ['data', 'doc', 'cidade', 'nome', ...ACUM_VALORES.map(([k]) => k)].every((k) => !String(l[k] ?? '').trim());
const linhaAcumOk = (l) => acumEmBranco(l) || !Object.values(problemasAcum(l)).some(Boolean);

const dBrA = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** Célula em VERMELHO pela conferência: menor que o registro anterior ou maior que o seguinte na base. */
function dicaVermelho(r, k) {
  if (!r) return '';
  const t = [];
  if (k in (r.menor_base || {})) t.push(`Menor que a base em ${dBrA(r.base_anterior.data)} (${dec2(r.menor_base[k])})`);
  else if (k in (r.menor_planilha || {})) t.push(`Menor que a linha ${r.planilha_anterior.i + 1} (${dBrA(r.planilha_anterior.data)}: ${dec2(r.menor_planilha[k])})`);
  if (k in (r.maior_base || {})) t.push(`Maior que a base em ${dBrA(r.base_posterior.data)} (${dec2(r.maior_base[k])}), a data seguinte`);
  return t.join(' · ');
}
/** Célula em ALERTA: cresceu mais de 3 milhões sobre o último registro da base. */
function dicaAlerta(r, k, l) {
  if (!r || !(k in (r.salto || {}))) return '';
  return `Cresceu ${dec2((decimal(l[k]) || 0) - r.salto[k])} sobre a base em ${dBrA(r.base_anterior.data)} (${dec2(r.salto[k])}): confira`;
}
/**
 * Referência de cada valor (sempre, mesmo quando está tudo certo): o registro anterior (base ou linha da tabela,
 * o de valor maior, que é o piso), o seguinte na base, a faixa aceita e a diferença. curta = linha embaixo da célula; titulo = ao passar o mouse.
 */
function refValor(r, k, l, linhas) {
  if (!r) return null;
  const v = decimal(l[k]);
  const dc = (iso) => dBrA(iso).slice(0, 5);
  let ant = r.base_anterior ? { valor: r.base_anterior[k], data: r.base_anterior.data, onde: 'base' } : null;
  const pa = r.planilha_anterior;
  // o piso é o MAIOR entre o anterior da base e a linha anterior da tabela (os dois valem)
  if (pa) { const x = decimal(linhas[pa.i]?.[k]); if (x !== null && !Number.isNaN(x) && (!ant || x > ant.valor || (x === ant.valor && pa.data > ant.data))) ant = { valor: x, data: pa.data, onde: `linha ${pa.i + 1}` }; }
  const pos = r.base_posterior ? { valor: r.base_posterior[k], data: r.base_posterior.data } : null;
  if (!ant && !pos) return { curta: r.sem_base ? '' : 'sem histórico', titulo: r.sem_base ? '' : 'Sem registro na base antes nem depois desta data' };
  const t = [];
  if (ant) t.push(`Anterior (${ant.onde}, ${dBrA(ant.data)}): ${dec2(ant.valor)}`);
  else t.push('Sem registro anterior a esta data');
  if (pos) t.push(`Seguinte (base, ${dBrA(pos.data)}): ${dec2(pos.valor)}`);
  t.push(`Aceito: ${ant ? `de ${dec2(ant.valor)}` : 'qualquer valor'}${pos ? ` até ${dec2(pos.valor)}` : ' para cima'}`);
  let curta = '';
  let tom = '';
  if (ant && v !== null && !Number.isNaN(v)) {
    const d = v - ant.valor;
    t.push(`Diferença sobre o anterior: ${d > 0 ? '+' : d < 0 ? '−' : ''}${dec2(Math.abs(d))}`);
    curta = d > 0 ? `▲ ${dec2(d)} · ${dc(ant.data)}` : d < 0 ? `▼ ${dec2(-d)} · ${dc(ant.data)}` : `= igual a ${dc(ant.data)}`;
    tom = d < 0 ? 'baixo' : d === 0 ? 'igual' : 'alto';
  } else if (pos) curta = `até ${dec2(pos.valor)} · ${dc(pos.data)}`;
  return { curta, titulo: t.join('\n'), tom };
}
/** Linhas da tabela no formato do envio: [data, doc, cidade, nome, positive, declared, negative, participant] */
const linhasParaEnvio = (ls, vazioComo = '', semBrancas = false) => (semBrancas ? ls.filter((l) => !acumEmBranco(l)) : ls).map((l) => [l.data, so(l.doc), l.cidade.trim(), l.nome.trim(), ...ACUM_VALORES.map(([k]) => { const n = decimal(l[k]); return n === null || Number.isNaN(n) ? vazioComo : n; })]);

function TabelaAcumulado({ api, linhas, setLinhas, conf = [], temBase = false }) {
  const set = (i, k, v) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  // PDRs do CNPJ/CPF na base de acumulados (cidade e nome), buscados quando o documento fica completo
  const [pdrs, setPdrs] = useState({});
  const buscando = useRef(new Map());
  const buscarPdrs = (d) => {
    if (pdrs[d]) return Promise.resolve(pdrs[d]);
    if (!buscando.current.has(d)) {
      buscando.current.set(d, api.get(`/acumulado/pdrs?doc=${d}`).then((r) => { setPdrs((p) => ({ ...p, [d]: r.pdrs })); return r.pdrs; }).catch(() => []));
    }
    return buscando.current.get(d);
  };
  /** CNPJ/CPF digitado: quando completo, puxa a cidade e o nome do PDR da base (mantém a cidade se ela já for de um PDR dele). */
  const mudarDoc = async (i, v) => {
    set(i, 'doc', mascaraDoc(v));
    const d = so(v);
    if (!docOk(d)) return;
    const ps = await buscarPdrs(d);
    if (!ps?.length) return;
    setLinhas((ls) => ls.map((l, j) => {
      if (j !== i || so(l.doc) !== d) return l;
      // cidade em branco: vem a da base. Cidade já digitada: fica como está (se não for desse CNPJ/CPF, não dá match e fica vermelha)
      const alvo = l.cidade.trim() ? ps.find((p) => norm(p.cidade) === norm(l.cidade)) : ps[0];
      if (!alvo) return l;
      return { ...l, cidade: alvo.cidade, nome: alvo.nome || l.nome };
    }));
  };
  // CNPJ/CPF vindos do Excel, colados ou já digitados: busca na base (até 200 por vez) para avisar logo, mesmo com a linha incompleta
  useEffect(() => {
    if (!temBase) return;
    const faltam = [...new Set(linhas.map((l) => so(l.doc)).filter((d) => docOk(d) && !pdrs[d] && !buscando.current.has(d)))].slice(0, 200);
    if (!faltam.length) return;
    const p = api.post('/acumulado/pdrs', { docs: faltam }).then((r) => { setPdrs((x) => ({ ...x, ...r.porDoc })); return r.porDoc; }).catch(() => ({}));
    faltam.forEach((d) => buscando.current.set(d, p.then((m) => m[d] || [])));
  }, [linhas, temBase, pdrs]);
  // linhas coladas: quando a base responde, a cidade em branco e o nome do PDR vêm dela (como ao digitar o CNPJ/CPF)
  useEffect(() => {
    if (!linhas.some((l) => l.colado)) return;
    setLinhas((ls) => {
      let mudou = false;
      const n = ls.map((l) => {
        if (!l.colado) return l;
        const d = so(l.doc); const ps = pdrs[d];
        if (docOk(d) && !ps) return l; // ainda buscando
        mudou = true;
        if (!ps?.length) return { ...l, colado: false };
        const alvo = l.cidade.trim() ? ps.find((p) => norm(p.cidade) === norm(l.cidade)) : ps[0];
        return alvo ? { ...l, colado: false, cidade: alvo.cidade, nome: l.nome.trim() || alvo.nome } : { ...l, colado: false };
      });
      return mudou ? n : ls;
    });
  }, [pdrs, linhas]);
  /** Colar do Excel: várias linhas e/ou colunas vão uma por célula, a partir da célula onde colou (cria as linhas que faltarem). */
  const colar = (i, coluna) => (e) => {
    const t = (e.clipboardData?.getData('text') || '').replace(/\r/g, '').replace(/\n+$/, '');
    if (!/[\t\n]/.test(t)) return; // um valor só: colagem normal
    e.preventDefault();
    let rows = t.split('\n').map((r) => r.split('\t'));
    if (rows.length > 1 && !/\d/.test(rows[0].join(''))) rows = rows.slice(1); // título copiado junto
    rows = rows.slice(0, 5000);
    const c0 = ACUM_COLS.indexOf(coluna);
    setLinhas((ls) => {
      const n = [...ls];
      rows.forEach((cells, a) => {
        const j = i + a;
        const l = { ...(n[j] || acumVazia()) };
        cells.forEach((bruto, b) => {
          const k = ACUM_COLS[c0 + b]; const v = String(bruto ?? '').trim();
          if (!k) return;
          if (k === 'data') l.data = dataIso(v.replace(/[.-]/g, '/'));
          else if (k === 'doc') { l.doc = docColado(v); l.colado = true; }
          else if (k === 'cidade' || k === 'nome') { l[k] = v; if (k === 'cidade') l.colado = true; }
          else l[k] = valorOk(v) ? dec2(decimal(v)) : v;
        });
        n[j] = l;
      });
      return n;
    });
  };
  /** CNPJ/CPF fora da base, ou cidade que não é dele na base (pela busca da tela, antes da linha estar completa). */
  const foraDaBase = (l) => {
    const d = so(l.doc); const ps = pdrs[d];
    if (!temBase || !docOk(d) || !ps) return {};
    if (!ps.length) return { doc: true };
    if (l.cidade.trim() && !ps.some((p) => norm(p.cidade) === norm(l.cidade))) return { cidade: true, cidades: ps.map((p) => p.cidade) };
    return {};
  };
  /** O que está errado em cada linha, em palavras (para o rodapé da tabela). */
  const avisosLinha = (l, r) => {
    if (acumEmBranco(l)) return { v: [], a: [] };
    const v = []; const a = []; const d = so(l.doc); const pr = problemasAcum(l); const fb = foraDaBase(l);
    if (!d) v.push('falta o CNPJ/CPF');
    else if (pr.doc) v.push(d.length === 11 || d.length === 14 ? `CNPJ/CPF ${l.doc} inválido (confira os dígitos)` : 'CNPJ/CPF incompleto');
    else if (fb.doc || r?.sem_doc) v.push(`CNPJ/CPF ${l.doc} não encontrado na base de acumulados (envia com observação)`);
    else if (fb.cidade || r?.sem_cidade) v.push(`cidade "${l.cidade.trim()}" não está na base para este CNPJ/CPF (na base: ${(fb.cidades || r?.cidades_doc || []).join(', ')}; envia com observação)`);
    const pd = problemaData(l.data);
    if (pd === 'futura') v.push('data depois de hoje');
    if (pd === 'ano') v.push('ano anterior ao atual');
    const faltam = [pd === 'falta' && 'data', pr.cidade && 'cidade', ...ACUM_VALORES.filter(([k]) => pr[k]).map(([, rot]) => rot)].filter(Boolean);
    if (faltam.length) v.push(`falta ou está inválido: ${faltam.join(', ')}`);
    for (const [k, rot] of ACUM_VALORES) { const t = dicaVermelho(r, k); if (t) v.push(`${rot}: ${t.toLowerCase()}`); }
    for (const [k, rot] of ACUM_VALORES) { const t = dicaAlerta(r, k, l); if (t) a.push(`${rot}: ${t.toLowerCase()}`); }
    return { v, a };
  };
  /** Troca de cidade: se for de outro PDR do mesmo CNPJ/CPF na base, traz o nome dele. */
  const mudarCidade = (i, v) => setLinhas((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const p = (pdrs[so(l.doc)] || []).find((x) => norm(x.cidade) === norm(v));
    return { ...l, cidade: v, nome: p?.nome || l.nome };
  }));
  const total = (k) => linhas.reduce((s, l) => s + (valorOk(l[k]) ? decimal(l[k]) : 0), 0);
  const comDados = linhas.filter((l) => !acumEmBranco(l)).length;
  return (
    <div className="sl-linhas">
      <div className="sl-scroll">
        <table className="table sl-table sl-table-acum">
          <thead><tr><th>#</th><th>Data acumulada</th><th>CNPJ/CPF</th><th>Cidade</th><th>Nome do PDR</th>{ACUM_VALORES.map(([, l]) => <th key={l} className="num">{l}</th>)}<th /></tr></thead>
          <tbody>
            {linhas.map((l, i) => {
              const pr = acumEmBranco(l) ? {} : problemasAcum(l);
              const r = conf[i];
              const ps = pdrs[so(l.doc)] || [];
              const cidadeDaLista = ps.find((p) => norm(p.cidade) === norm(l.cidade));
              const fb = foraDaBase(l);
              const foraBase = { doc: r?.sem_doc || fb.doc, cidade: r?.sem_cidade || fb.cidade };
              const cls = (k) => (pr[k] || foraBase[k] || dicaVermelho(r, k) ? 'sl-invalido' : dicaAlerta(r, k, l) ? 'sl-alerta-cel' : '');
              const av = avisosLinha(l, r);
              const pd = problemaData(l.data);
              const dicaData = pd === 'futura' ? 'Data depois de hoje' : pd === 'ano' ? 'Ano anterior ao atual' : undefined;
              const dicaDoc = foraBase.doc ? 'CNPJ/CPF não encontrado na base de acumulados' : undefined;
              const dicaCidade = foraBase.cidade ? `Cidade não encontrada na base para este CNPJ/CPF (na base: ${(fb.cidades || r?.cidades_doc || []).join(', ')})` : undefined;
              return (
                <tr key={l.k} className={av.v.length ? 'sl-tr-fora' : av.a.length ? 'sl-tr-alerta' : ''}>
                  <td className="muted small sl-acum-n">{i + 1}{(foraBase.doc || foraBase.cidade) && <span className="sl-tag-base sl-vermelho" title={dicaDoc || dicaCidade}><AlertTriangle size={13} /></span>}{r?.mesma_data_base && <span className="sl-tag-base" title="Esta data já está na base de acumulados"><Database size={13} /></span>}</td>
                  <td><input type="date" className={cls('data')} title={dicaData} value={l.data} max={hojeBr()} onChange={(e) => set(i, 'data', e.target.value)} onPaste={colar(i, 'data')} /></td>
                  <td><input className={cls('doc')} title={dicaDoc} value={l.doc} onChange={(e) => mudarDoc(i, e.target.value)} onPaste={colar(i, 'doc')} placeholder="CPF ou CNPJ" inputMode="numeric" /></td>
                  <td>
                    {ps.length > 1 && cidadeDaLista ? (
                      <select className="sl-acum-cidade" value={cidadeDaLista.cidade} title="Este CNPJ/CPF tem PDR em mais de uma cidade na base"
                        onChange={(e) => mudarCidade(i, e.target.value === '__outra' ? '' : e.target.value)}>
                        {ps.map((p) => <option key={p.cidade} value={p.cidade}>{p.cidade}</option>)}
                        <option value="__outra">Outra cidade…</option>
                      </select>
                    ) : (
                      <input className={cls('cidade')} title={dicaCidade} value={l.cidade} onChange={(e) => mudarCidade(i, e.target.value)} onPaste={colar(i, 'cidade')} placeholder="Cidade"
                        onFocus={() => { if (docOk(l.doc)) buscarPdrs(so(l.doc)); }} list={ps.length ? `sl-cid-${so(l.doc)}` : undefined} />
                    )}
                  </td>
                  <td><input className="sl-acum-nome" value={l.nome} onChange={(e) => set(i, 'nome', e.target.value)} onPaste={colar(i, 'nome')} placeholder="Nome do PDR" /></td>
                  {ACUM_VALORES.map(([k]) => {
                    const ref = refValor(r, k, l, linhas);
                    const titulo = [dicaVermelho(r, k) || dicaAlerta(r, k, l), ref?.titulo].filter(Boolean).join('\n\n') || undefined;
                    return (
                      <td key={k} title={titulo}><input className={`num ${cls(k)}`} inputMode="decimal" value={l[k]} placeholder="0,00"
                        onChange={(e) => set(i, k, e.target.value)} onPaste={colar(i, k)} onBlur={() => { if (valorOk(l[k])) set(i, k, dec2(decimal(l[k]))); }} />
                        {ref?.curta && <div className={`sl-acum-ref ${ref.tom ? `sl-ref-${ref.tom}` : ''}`}>{ref.curta}</div>}</td>
                    );
                  })}
                  <td><button type="button" className="sl-x" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} title="Tirar linha"><Trash2 size={15} /></button></td>
                </tr>
              );
            })}
          </tbody>
          {comDados > 1 && <tfoot><tr><td colSpan={5} className="small muted">Total ({comDados} linhas)</td>{ACUM_VALORES.map(([k]) => <td key={k} className="num small"><b>{dec2(total(k))}</b></td>)}<td /></tr></tfoot>}
        </table>
        {Object.entries(pdrs).map(([d, ps]) => <datalist key={d} id={`sl-cid-${d}`}>{ps.map((p) => <option key={p.cidade} value={p.cidade} />)}</datalist>)}
      </div>
      <div className="sl-linhas-acoes">
        <Button type="button" className="btn-sm" onClick={() => setLinhas((ls) => [...ls, { ...acumVazia(ls.at(-1)?.data || ''), doc: ls.at(-1)?.doc || '', cidade: ls.at(-1)?.cidade || '', nome: ls.at(-1)?.nome || '' }])}><Plus size={14} /> Adicionar linha</Button>
      </div>
      {(() => {
        const todas = linhas.map((l, i) => ({ i, ...avisosLinha(l, conf[i]) }));
        const verm = todas.filter((x) => x.v.length); const alert = todas.filter((x) => x.a.length);
        if (!verm.length && !alert.length) return null;
        return (
          <ul className="sl-avisos-linhas small">
            {verm.slice(0, 8).map((x) => <li key={`v${x.i}`}><b>Linha {x.i + 1}:</b> {x.v.join('; ')}.</li>)}
            {verm.length > 8 && <li>… e mais {verm.length - 8} linha(s) em vermelho.</li>}
            {alert.slice(0, 8).map((x) => <li key={`a${x.i}`} className="sl-li-alerta"><b>Linha {x.i + 1} (alerta):</b> {x.a.join('; ')}.</li>)}
            {alert.length > 8 && <li className="sl-li-alerta">… e mais {alert.length - 8} linha(s) com alerta.</li>}
            <li className="muted"><b className="sl-vermelho">Vermelho</b>: não envia, corrija ou tire a linha na lixeira; só CNPJ/CPF ou cidade fora da base envia, com observação. <b className="sl-amarelo">Alerta</b>: envia com uma observação.</li>
          </ul>
        );
      })()}
    </div>
  );
}

// ------------------------------------------------------------------ anexo
function Anexo({ atual, novo, setNovo, accept = '.xlsx,.xls', rotulo = 'Anexar Excel', onEnviado }) {
  const ref = useRef();
  const [enviando, setEnviando] = useState(false);
  const toast = useToast();
  const escolher = async (f) => {
    setEnviando(true);
    try {
      const r = await fetch(`/api/m/solicitacoes/arquivos?nome=${encodeURIComponent(f.name)}`, { method: 'POST', credentials: 'same-origin', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Não foi possível anexar.');
      setNovo(d);
      onEnviado?.(d);
    } catch (e) { toast(e.message, 'erro'); } finally { setEnviando(false); }
  };
  const mostrar = novo || atual;
  return (
    <div className="sl-anexo">
      {mostrar ? (
        <span className="sl-arq"><FileSpreadsheet size={18} /> <b>{mostrar.nome}</b> <span className="muted small">{kb(mostrar.tamanho)}{novo && atual ? ' · substitui a planilha anterior' : ''}</span></span>
      ) : <span className="muted">Nenhum arquivo</span>}
      <Button type="button" variant="outline" className="btn-sm" onClick={() => ref.current.click()} disabled={enviando}>
        <Paperclip size={14} /> {enviando ? 'Enviando…' : mostrar ? 'Trocar planilha' : rotulo}
      </Button>
      <input ref={ref} type="file" hidden accept={accept} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) escolher(f); }} />
    </div>
  );
}

// ------------------------------------------------------------------ formulário (nova / editar)
const TIPO_BOTOES = [['exclusao', 'Exclusão de cargas'], ['insercao', 'Inserção de dados'], ['acumulado', 'Acumulado']];

export function FormPedido({ api, cfg, pedido, onSalvo, onCancelar }) {
  const editando = !!pedido;
  const [f, setF] = useState(() => ({
    projeto: pedido?.projeto || cfg.projetos[0] || '', tipo: pedido?.tipo || 'exclusao', subtipo: pedido?.subtipo || 'insercao',
    cod_visita: pedido?.cod_visita || '', id_carga: pedido?.id_carga || '', motivo: pedido?.motivo || '', titulo: pedido?.titulo || '',
    descricao: pedido?.descricao || '', data_inicial: pedido?.data_inicial || '', data_final: pedido?.data_final || '',
  }));
  const [linhas, setLinhas] = useState(() => (pedido?.linhas?.length
    ? pedido.linhas.map((l) => ({ ...linhaVazia(), ...l, documento: mascaraDoc(l.documento), data: l.data || '' }))
    : [linhaVazia(), linhaVazia()]));
  const [novoAnexo, setNovoAnexo] = useState(null);
  // linhas do Acumulado · Inserção: começa com uma em branco (preenche na mão ou importa o Excel); ao editar, vem da planilha
  const [linhasQ, setLinhasQ] = useState(() => (pedido?.anexo ? null : [acumVazia()]));
  const [planilha, setPlanilha] = useState({ nome: pedido?.anexo?.nome || '', erros: [], lendo: false });
  const acumIns = f.tipo === 'acumulado' && f.subtipo === 'insercao';
  /** Lê as linhas do Excel guardado no HUB e preenche a tabela. */
  const carregarPlanilha = async (arq) => {
    setPlanilha((x) => ({ ...x, lendo: true, erros: [] }));
    try {
      const r = await api.get(`/arquivos/${arq.id}/qima`);
      setPlanilha({ nome: r.nome, erros: r.erros, lendo: false });
      if (!r.erros.length) setLinhasQ(r.linhas.length ? r.linhas.map(acumDaPlanilha) : [acumVazia()]);
    } catch (e) { setPlanilha((x) => ({ ...x, lendo: false, erros: [e.message] })); }
  };
  useEffect(() => { if (pedido?.anexo && pedido.tipo === 'acumulado' && pedido.subtipo === 'insercao') carregarPlanilha(pedido.anexo); }, []);
  /** Excel novo: troca as linhas da tabela (pergunta antes se já tem linha preenchida). */
  const importarExcel = async (arq) => {
    const cheias = (linhasQ || []).filter((l) => !acumEmBranco(l)).length;
    if (cheias && !await confirmar({ titulo: 'Trocar as linhas da tabela?', mensagem: `As ${cheias} linha(s) da tabela serão trocadas pelas do Excel.`, confirmar: 'Trocar' })) return;
    carregarPlanilha(arq);
  };
  // conferência com a base de acumulados e entre as datas da tabela (enquanto a pessoa edita)
  const [conf, setConf] = useState({ carga: undefined, res: [] });
  useEffect(() => {
    if (!acumIns || !linhasQ?.length) return undefined;
    const t = setTimeout(async () => {
      try {
        const r = await api.post('/acumulado/conferir', { linhas: linhasParaEnvio(linhasQ, null) });
        const res = []; r.resultado.forEach((x) => { if (x) res[x.i] = x; });
        setConf({ carga: r.carga, res });
      } catch { /* a conferência de novo no envio */ }
    }, 600);
    return () => clearTimeout(t);
  }, [linhasQ, acumIns]);
  const [justificar, setJustificar] = useState(null); // { linhas } quando o servidor pede a justificativa
  const [justificativa, setJustificativa] = useState(pedido?.justificativa || '');
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const confirmar = useConfirm();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const correcao = f.tipo === 'acumulado' && f.subtipo === 'correcao';
  const anexoObrig = f.tipo === 'insercao' || acumIns;
  const temAnexo = !!(novoAnexo || pedido?.anexo);
  const falta = [];
  if (f.tipo === 'exclusao') {
    if (!f.cod_visita.trim()) falta.push('o código da visita'); if (!f.id_carga.trim()) falta.push('o ID da carga');
    if (!f.motivo.trim()) falta.push('o motivo'); if (!f.descricao.trim()) falta.push('a descrição');
  } else if (f.tipo === 'insercao') {
    if (!f.cod_visita.trim()) falta.push('o código da visita'); if (!temAnexo) falta.push('o anexo Excel'); if (!f.descricao.trim()) falta.push('a descrição');
  } else if (!correcao) {
    if (!f.data_inicial || !f.data_final) falta.push('o período'); if (!f.titulo.trim()) falta.push('o título');
    if (!linhasQ?.some((l) => !acumEmBranco(l))) falta.push('as linhas (preencha a tabela ou importe o Excel)'); if (!f.descricao.trim()) falta.push('a descrição');
  }
  const ruinsQ = acumIns && linhasQ ? linhasQ.filter((l) => !linhaAcumOk(l)).length : 0;
  const av = correcao ? avisosLinhas(linhas) : { falta: [], aviso: [] };
  const faltaTxt = [falta.length ? `Falta ${falta.join(', ')}.` : '', ...av.falta, ruinsQ ? `Corrija as células em vermelho (${ruinsQ} linha(s)).` : ''].filter(Boolean).join(' ');

  const enviar = async (confirmado = false, just = undefined) => {
    setErro('');
    if (faltaTxt) return setErro(faltaTxt);
    const body = { ...f, subtipo: f.tipo === 'acumulado' ? f.subtipo : null, arquivo_id: acumIns ? undefined : novoAnexo?.id, confirmar: confirmado,
      linhas_qima: acumIns ? linhasParaEnvio(linhasQ, '', true) : undefined,
      planilha_nome: acumIns ? planilha.nome : undefined, justificativa: just,
      linhas: correcao ? linhas.map(({ k, ...l }) => ({ ...l, documento: so(l.documento) })) : undefined };
    setBusy(true);
    try {
      const r = editando ? await api.put(`/meus/${pedido.id}`, body) : await api.post('/meus', body);
      window.dispatchEvent(new Event('qh:atualizar'));
      onSalvo(r);
    } catch (e) {
      if (e.status === 409 && e.data?.menor) { setJustificar({ linhas: e.data.linhas || [], confirmado }); return; }
      if (e.status === 409 && await confirmar({ titulo: 'Confira antes de enviar', mensagem: `${e.message}\n\nEstá certo assim?`, confirmar: 'Enviar mesmo assim', cancelar: 'Revisar' })) {
        setBusy(false);
        return enviar(true);
      }
      if (e.status !== 409) setErro(e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="sl-form-wrap">
      <div className="panel sl-form">
        <div className="sl-form-head">{editando ? `${pedido.status === 'correcao' ? 'Corrigir' : 'Editar'} solicitação ${pedido.codigo}` : 'Nova solicitação'}</div>
        <div className="sl-form-body">
          {pedido?.status === 'correcao' && pedido.obs_central && <div className="alert sl-alerta-correcao"><b>A central pediu correção:</b> {pedido.obs_central}</div>}
          <Field label="Projeto"><select value={f.projeto} onChange={set('projeto')}>{cfg.projetos.map((p) => <option key={p}>{p}</option>)}</select></Field>
          <div className="sl-seg">
            {TIPO_BOTOES.map(([k, l]) => (
              <button key={k} type="button" className={f.tipo === k ? 'on' : ''} disabled={editando} onClick={() => { setF({ ...f, tipo: k }); setErro(''); }}>{l}</button>
            ))}
          </div>
          {f.tipo === 'acumulado' && (
            <Field label="Tipo de acumulado">
              <select value={f.subtipo} onChange={set('subtipo')} disabled={editando}><option value="insercao">Inserção</option><option value="correcao">Correção</option></select>
            </Field>
          )}
          {f.tipo === 'acumulado' && f.subtipo === 'insercao' && (
            <div className="sl-grid2">
              <Field label="Data inicial"><input type="date" value={f.data_inicial} onChange={set('data_inicial')} /></Field>
              <Field label="Data final"><input type="date" value={f.data_final} min={f.data_inicial} onChange={set('data_final')} /></Field>
            </div>
          )}
          {f.tipo !== 'acumulado' && <Field label="Código da visita"><input value={f.cod_visita} onChange={set('cod_visita')} placeholder="Código da visita" /></Field>}
          {f.tipo === 'exclusao' && <>
            <Field label="ID da carga"><input value={f.id_carga} onChange={set('id_carga')} placeholder="ID da carga" /></Field>
            <Field label="Motivo"><textarea rows={2} value={f.motivo} onChange={set('motivo')} placeholder="Por que a carga deve ser excluída" /></Field>
          </>}
          {f.tipo === 'acumulado' && f.subtipo === 'insercao' && <Field label="Título"><input value={f.titulo} onChange={set('titulo')} placeholder="Título" /></Field>}
          {correcao && <>
            <div className="sl-label">Correção — uma linha por visita</div>
            <TabelaLinhas linhas={linhas} setLinhas={setLinhas} />
          </>}
          <Field label={correcao ? 'Observação (opcional)' : 'Descrição'}><textarea rows={3} value={f.descricao} onChange={set('descricao')} placeholder={correcao ? 'Observação (opcional)' : 'Descrição'} /></Field>
          {anexoObrig && (f.tipo === 'acumulado'
            ? (
              <>
                <Field label="Planilha (.xlsx, modelo do QIMA One)">
                  <Anexo atual={pedido?.anexo} novo={novoAnexo} setNovo={setNovoAnexo} accept=".xlsx" rotulo="Importar Excel" onEnviado={importarExcel} />
                  <p className="small muted sl-m0">Colunas: <b>Data acumulada · CNPJ/CPF · Cidade · Nome do PDR · Positiva · Declarada · Negativa · Participante</b> (o modelo do QIMA One em inglês também serve).
                    As linhas aparecem na tabela abaixo. Também dá para preencher direto na tabela ou <b>colar do Excel</b> (Ctrl+V numa célula: uma coluna inteira vai uma por linha). Ao digitar o CNPJ/CPF, a cidade e o nome do PDR vêm da base.</p>
                  {planilha.lendo && <p className="small muted sl-m0">Lendo a planilha…</p>}
                  {planilha.erros.length > 0 && <div className="sl-falta">{planilha.erros.join(' ')}</div>}
                </Field>
                {linhasQ && <div className="sl-acum-largo">
                  <div className="sl-label">Acumulado — {linhasQ.filter((l) => !acumEmBranco(l)).length} linha(s)</div>
                  {conf.carga === null && <p className="small muted sl-m0">A Central ainda não carregou a base de acumulados: por enquanto só a sequência entre as datas da tabela é conferida.</p>}
                  {conf.carga && <p className="small muted sl-m0">Conferido com a base de acumulados de {fmtDateTime(conf.carga.created_at)}
.</p>}
                  <TabelaAcumulado api={api} linhas={linhasQ} setLinhas={setLinhasQ} conf={conf.res} temBase={!!conf.carga} />
                </div>}
              </>
            )
            : <Field label="Anexo (Excel)"><Anexo atual={pedido?.anexo} novo={novoAnexo} setNovo={setNovoAnexo} /></Field>)}

          {(faltaTxt || av.aviso.length > 0 || erro) && (
            <div className="sl-avisos">
              {(erro || faltaTxt) && <div className="sl-falta">{erro || faltaTxt}</div>}
              {!erro && av.aviso.length > 0 && <div className="sl-aviso">Aviso: {av.aviso.join('; ')}. Vamos pedir sua confirmação ao enviar.</div>}
            </div>
          )}
          {justificar && (
            <Modal title="Linhas que precisam de observação" onClose={() => setJustificar(null)} wide
              footer={<><Button variant="outline" onClick={() => setJustificar(null)}>Voltar e corrigir</Button>
                <Button disabled={!justificativa.trim() || busy} onClick={() => { const j = justificativa.trim(); setJustificar(null); enviar(true, j); }}>Enviar com a justificativa</Button></>}>
              <p className="small sl-m0">Estas linhas estão fora da base de acumulados (CNPJ/CPF ou cidade não encontrados) ou cresceram mais de 3 milhões sobre o último registro da base. A Central vai ver a sua observação:</p>
              <ul className="small sl-lista-menor">{justificar.linhas.map((t) => <li key={t}>{t}</li>)}</ul>
              <Field label="Observação (obrigatória para enviar assim)">
                <textarea rows={3} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} placeholder="Explique o motivo (ex.: PDR novo, ainda fora da base; volume grande confirmado com o PDR)" autoFocus />
              </Field>
            </Modal>
          )}
          <div className="sl-form-acoes">
            <Button onClick={() => enviar(false)} disabled={busy}><Send size={15} /> {busy ? 'Enviando…' : editando ? (pedido.status === 'correcao' ? 'Reenviar corrigida' : 'Salvar alterações') : 'Criar solicitação'}</Button>
            <Button variant="outline" onClick={onCancelar}>Cancelar</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ conversa
export function Conversa({ api, pedido, lado, onNova }) {
  const [msgs, setMsgs] = useState(pedido.mensagens);
  const [t, setT] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const fim = useRef();
  useEffect(() => { setMsgs(pedido.mensagens); }, [pedido]);
  useEffect(() => { fim.current?.scrollIntoView({ block: 'nearest' }); }, [msgs.length]);
  // busca só a conversa (não o pedido inteiro) e não consulta com a aba em segundo plano
  const atualizar = () => { if (document.hidden) return; api.get(`/pedidos/${pedido.id}/mensagens${lado === 'central' ? '?lado=central' : ''}`).then((p) => setMsgs(p.mensagens)).catch(() => {}); };
  useEffect(() => { const i = setInterval(atualizar, 20000); return () => clearInterval(i); }, [pedido.id]);
  const enviar = async () => {
    if (!t.trim()) return;
    setBusy(true);
    try { const r = await api.post(`/pedidos/${pedido.id}/mensagens`, { texto: t, lado }); setMsgs(r.mensagens); setT(''); onNova?.(); } catch (e) { toast(e.message, 'erro'); } finally { setBusy(false); }
  };
  const fechado = ['cancelado'].includes(pedido.status);
  return (
    <div className="sl-chat">
      <div className="sl-chat-head"><span><MessageSquare size={15} /> Conversa {lado === 'central' ? 'com o solicitante' : 'com a central'}</span>
        <button type="button" className="sl-link" onClick={atualizar}><RefreshCw size={13} /> Atualizar</button></div>
      <div className="sl-chat-msgs">
        {!msgs.length ? <Empty>Nenhuma mensagem ainda.</Empty> : msgs.map((m) => (
          m.papel === 'sistema'
            ? <div key={m.id} className="sl-msg-sis">{m.texto} · {fmtDateTime(m.created_at)}</div>
            : (
              <div key={m.id} className={`sl-msg ${m.papel === lado ? 'minha' : 'outra'}`}>
                <div className="sl-msg-quem">{m.autor_nome} · {m.papel === 'central' ? 'Central' : 'Solicitante'}</div>
                <div className="sl-msg-txt">{m.texto}</div>
                <div className="sl-msg-quando">{fmtDateTime(m.created_at)}{m.papel === lado && <> · {m.lida ? 'lida' : 'não lida'}</>}</div>
              </div>
            )
        ))}
        <div ref={fim} />
      </div>
      {!fechado && (
        <div className="sl-chat-novo">
          <textarea rows={2} value={t} onChange={(e) => setT(e.target.value)} placeholder={lado === 'central' ? 'Escreva para o solicitante (ex.: qual linha deu erro)' : 'Escreva uma mensagem para a central'}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) enviar(); }} />
          <Button onClick={enviar} disabled={busy || !t.trim()}><Send size={15} /> Enviar</Button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ dados do pedido
export function DadosPedido({ p, central }) {
  const campos = [
    central && ['Solicitante', p.solicitante_nome], central && ['E-mail', p.solicitante_email],
    ['Data do pedido', fmtDateTime(p.created_at)], ['Projeto', p.projeto], ['Código da visita', p.cod_visita], ['ID da carga', p.id_carga],
    ['Título', p.titulo], p.data_inicial && ['Período', `${fmtDate(p.data_inicial)} a ${fmtDate(p.data_final)}`],
    p.responsavel_nome && ['Atendido por', p.responsavel_nome], p.concluido_at && ['Concluído em', fmtDateTime(p.concluido_at)],
  ].filter((c) => c && c[1]);
  const total = (k) => p.linhas.reduce((s, l) => s + l[k], 0);
  return (
    <>
      <div className="sl-campos">{campos.map(([k, v]) => <div key={k}><small>{k}</small><span>{v}</span></div>)}</div>
      {p.motivo && <><div className="sl-label">Motivo</div><div className="sl-texto">{p.motivo}</div></>}
      {p.descricao && <><div className="sl-label">{p.subtipo === 'correcao' ? 'Observação do solicitante' : 'Descrição'}</div><div className="sl-texto">{p.descricao}</div></>}
      {p.arquivos.length > 0 && (
        <>
          <div className="sl-label">Anexo</div>
          <div className="sl-arquivos">
            {p.arquivos.map((a) => (
              <a key={a.id} className={`sl-arq-link ${a.ativo ? '' : 'antigo'}`} href={`/api/m/solicitacoes/arquivos/${a.id}`}>
                <FileSpreadsheet size={16} /> {a.nome} <span className="muted small">{kb(a.tamanho)} · {fmtDateTime(a.created_at)}{a.ativo ? '' : ' · versão anterior'}</span> <Download size={14} />
              </a>
            ))}
          </div>
        </>
      )}
      {p.linhas.length > 0 && (
        <>
          <div className="sl-label">Linhas da correção ({p.linhas.length}){central && <a className="sl-link sl-ml" href={`/api/m/solicitacoes/central/pedidos/${p.id}/linhas.xlsx`}><Download size={13} /> Baixar em Excel</a>}</div>
          <div className="sl-scroll sl-scroll-ver">
            <table className="table sl-table sl-table-ver">
              <thead><tr><th>Código</th><th>CNPJ / CPF</th><th>Data</th>{VALORES.map(([, l]) => <th key={l} className="num">{l}</th>)}</tr></thead>
              <tbody>{p.linhas.map((l) => <tr key={l.id}><td className="cell-strong">{l.cod_visita}</td><td>{l.documento_fmt || '—'}</td><td>{fmtDate(l.data)}</td>{VALORES.map(([k]) => <td key={k} className="num">{numBr(l[k])}</td>)}</tr>)}</tbody>
              {p.linhas.length > 1 && <tfoot><tr><td colSpan={3} className="small muted">Total</td>{VALORES.map(([k]) => <td key={k} className="num"><b>{numBr(total(k))}</b></td>)}</tr></tfoot>}
            </table>
          </div>
        </>
      )}
      {p.justificativa && <><div className="sl-label">Justificativa (fora da base ou alerta)</div><div className="sl-texto sl-texto-correcao">{p.justificativa}</div></>}
      {p.obs_central && <><div className="sl-label">Observação da central</div><div className={`sl-texto ${p.status === 'correcao' ? 'sl-texto-correcao' : ''}`}>{p.obs_central}</div></>}
    </>
  );
}
