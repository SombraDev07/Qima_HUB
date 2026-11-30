import { useEffect, useRef, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Search, MessageSquare, FileSpreadsheet, Play, Undo2, CheckCircle2, RotateCcw, Plus, User, Download, Upload } from 'lucide-react';
import { Alert, Button, Card, Empty, Modal, PageHeader, fmtDate, fmtDateTime, norm, useAction, useConfirm, useToast } from '@hub';
import { Conversa, DadosPedido, Status, numBr } from './shared.jsx';

const QIMA = { aguardando: ['Aguardando importação', 'amarelo'], importado: ['Importado no QIMA One', 'verde'] };
const SeloQima = ({ s }) => (QIMA[s] ? <span className={`sl-st sl-st-${QIMA[s][1]}`}>{QIMA[s][0]}</span> : null);
const num2 = (n) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dBr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

const fmtDoc = (d) => (String(d).length === 14 ? String(d).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(d).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4'));
const MINUSC = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
const titulo = (s) => String(s || '').toLowerCase().split(/\s+/).filter(Boolean).map((p, i) => (i > 0 && MINUSC.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
const datasBr = (ds) => ds.map(dBr).join(', ');

/** Relatório gravado pela extensão: o que não entrou e, por PDR, inferiores, saltos, atenção e duplicadas. */
function RelatorioQima({ rel }) {
  const c = rel.contagem;
  const comAlgo = rel.pdrs.filter((p) => p.erros.length || p.saltos.length || p.atencao?.length || p.duplicadas?.length);
  return (
    <div className="sl-qima-rel">
      <div className="sl-qima-chips">
        <span className="sl-st sl-st-cinza">{c.importadas}/{c.enviadas} importada(s)</span>
        {c.valid > 0 && <span className="sl-st sl-st-verde">{c.valid} válida(s)</span>}
        {c.duplicate > 0 && <span className="sl-st sl-st-cinza">{c.duplicate} duplicada(s)</span>}
        {rel.total_erros > 0 && <span className="sl-st sl-st-vermelho">{rel.total_erros} inferior(es)</span>}
        {rel.total_saltos > 0 && <span className="sl-st sl-st-amarelo">{rel.total_saltos} salto(s)</span>}
        {c.attention > 0 && <span className="sl-st sl-st-roxo">{c.attention} em atenção</span>}
        {rel.nao_encontradas.length > 0 && <span className="sl-st sl-st-laranja">{rel.nao_encontradas.length} sem PDR</span>}
      </div>
      {rel.aviso_previa && <div className="small muted">Prévia do QIMA One: {rel.aviso_previa}</div>}
      {rel.nao_encontradas.length > 0 && (
        <div className="sl-qima-bloco laranja small">
          <b>🟠 Não entraram no QIMA One — CNPJ/CPF e cidade sem PDR correspondente</b>
          <ul className="sl-qima-lista">
            {rel.nao_encontradas.slice(0, 30).map((l) => <li key={l.n}>Linha {l.n} · {fmtDoc(l.doc)} · {titulo(l.cidade)} · {dBr(l.data)}{l.nome ? ` · ${l.nome}` : ''}</li>)}
            {rel.nao_encontradas.length > 30 && <li>… e mais {rel.nao_encontradas.length - 30} linha(s)</li>}
          </ul>
        </div>
      )}
      {comAlgo.map((p) => (
        <div key={`${p.doc}${p.cidade}`} className="sl-qima-bloco small">
          <b>{p.nome || 'PDR'} · {fmtDoc(p.doc)} · {titulo(p.cidade)}</b>
          {p.erros.length > 0 && <><div className="sl-qima-sec">🔴 Valor menor que o acumulado anterior</div>
            <ul className="sl-qima-lista">{p.erros.map((e, i) => <li key={i}>{e.campo} ({dBr(e.data)}): {num2(e.valor)} — inferior ao valor de {dBr(e.data_anterior)} ({num2(e.anterior)}).</li>)}</ul></>}
          {p.saltos.length > 0 && <><div className="sl-qima-sec">🟡 Salto de {rel.fator_salto}× ou mais — confira a digitação</div>
            <ul className="sl-qima-lista">{p.saltos.map((s, i) => <li key={i}>{s.campo} ({dBr(s.data)}): {num2(s.valor)} — {s.vezes}× o valor de {dBr(s.data_anterior)} ({num2(s.anterior)}).</li>)}</ul></>}
          {p.atencao?.length > 0 && <div className="sl-qima-sec">🟣 Em atenção no QIMA One: <span className="muted">{datasBr(p.atencao)}</span></div>}
          {p.duplicadas?.length > 0 && <div className="sl-qima-sec">⚪ Duplicadas (já existiam no QIMA One): <span className="muted">{datasBr(p.duplicadas)}</span></div>}
        </div>
      ))}
      {!rel.total_erros && !rel.total_saltos && !rel.nao_encontradas.length && <div className="small">✅ Sequência do acumulado conferida: nenhum valor menor que o anterior e nenhum salto grande.</div>}
    </div>
  );
}

/** Conectar a extensão do QIMA One: gera o código (token) que a pessoa cola na extensão. */
const apiHub = async (url, method = 'GET') => {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined, body: method === 'POST' ? '{}' : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
  return d;
};
/** Base de acumulados: a Central sobe a exportação dos Dados acumulados do QIMA One; cada carga substitui a anterior. */
function BaseAcumulados({ onClose }) {
  const [carga, setCarga] = useState(undefined);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState('');
  const toast = useToast();
  const ref = useRef();
  useEffect(() => { apiHub('/api/m/solicitacoes/central/base').then((r) => setCarga(r.carga)).catch(() => setCarga(null)); }, []);
  const subir = async (f) => {
    setEnviando(true); setAviso('');
    try {
      const r = await fetch(`/api/m/solicitacoes/central/base?nome=${encodeURIComponent(f.name)}`, { method: 'POST', credentials: 'same-origin', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
      setCarga(d.carga);
      if (d.carga.ignoradas) setAviso(`${d.carga.ignoradas} linha(s) ignorada(s) por dado incompleto (ex.: linha ${d.exemplos_ignoradas.join(', ')}).`);
      toast('Base de acumulados atualizada');
    } catch (e) { toast(e.message, 'erro'); } finally { setEnviando(false); }
  };
  return (
    <Modal title="Base de acumulados" onClose={onClose}>
      <div className="sl-ext">
        <p className="small sl-m0">Exporte os <b>Dados acumulados</b> do QIMA One (.xlsx ou .csv) e suba aqui. Os solicitantes passam a ver, na tabela da Inserção,
          quando um valor fica menor que o acumulado anterior do mesmo PDR (CNPJ/CPF + cidade). Cada carga substitui a base inteira.</p>
        {carga === undefined ? <Empty>Carregando…</Empty> : carga ? (
          <div className="small">Base atual: <b>{carga.arquivo}</b> · {Number(carga.linhas).toLocaleString('pt-BR')} data(s) de {Number(carga.pdrs).toLocaleString('pt-BR')} PDR(s) · carregada em {fmtDateTime(carga.created_at)} por {carga.por_nome}</div>
        ) : <Alert>Nenhuma base carregada ainda.</Alert>}
        {aviso && <div className="small muted">{aviso}</div>}
        <div>
          <Button onClick={() => ref.current.click()} disabled={enviando}><Upload size={15} /> {enviando ? 'Carregando…' : carga ? 'Substituir base' : 'Subir base'}</Button>
          <input ref={ref} type="file" hidden accept=".xlsx,.csv" onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) subir(f); }} />
        </div>
      </div>
    </Modal>
  );
}

function ConectarExtensao({ onClose }) {
  const [st, setSt] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [run, busy] = useAction();
  const confirmar = useConfirm();
  const load = () => apiHub('/api/auth/ext/status').then(setSt).catch(() => setSt({ pode: false }));
  useEffect(() => { load(); }, []);
  const gerar = async () => {
    if (st?.conectada && !await confirmar({ titulo: 'Gerar um código novo?', mensagem: 'A extensão que está conectada agora para de funcionar até receber o código novo.', confirmar: 'Gerar' })) return;
    const r = await run(() => apiHub('/api/auth/ext/conectar', 'POST'));
    if (r) { setCodigo(r.token); setCopiado(false); load(); }
  };
  const desconectar = async () => { if (await run(() => apiHub('/api/auth/ext/desconectar', 'POST'), 'Extensão desconectada')) { setCodigo(''); load(); } };
  const copiar = async () => { try { await navigator.clipboard.writeText(codigo); setCopiado(true); } catch { setCopiado(false); } };
  return (
    <Modal title="Extensão do QIMA One" onClose={onClose}>
      {!st ? <Empty>Carregando…</Empty> : !st.pode ? <Alert>A extensão é para quem é da Central do Solicitações.</Alert> : (
        <div className="sl-ext">
          <p className="small sl-m0">A extensão importa as planilhas da fila nos Dados acumulados do QIMA One (com você logado lá), lê o resultado e devolve o relatório para cá.
            O código abaixo só dá acesso a essa fila: não abre nada mais do HUB.</p>
          <div className="small">{st.conectada ? <>Conectada · último uso {fmtDateTime(st.ultimo_uso)} · vale até {fmtDateTime(st.expira_em)}</> : 'Nenhuma extensão conectada.'}</div>
          {codigo && (
            <div className="sl-ext-codigo">
              <div className="small"><b>Copie e cole na extensão</b> (ícone da extensão → Conectar ao HUB). Ele aparece só agora.</div>
              <code>{codigo}</code>
              <Button className="btn-sm" onClick={copiar}>{copiado ? 'Copiado ✓' : 'Copiar código'}</Button>
            </div>
          )}
          <div className="sl-det-botoes">
            <Button onClick={gerar} disabled={busy}>{st.conectada ? 'Gerar código novo' : 'Gerar código de conexão'}</Button>
            {st.conectada && <Button variant="outline" onClick={desconectar} disabled={busy}>Desconectar</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Acumulado · Inserção: prévia do que vai para o QIMA One, CSV pronto e marcação de importado. */
function PainelQima({ api, p, onMudou }) {
  const [q, setQ] = useState(null);
  const [erro, setErro] = useState('');
  const [run, busy] = useAction();
  const confirmar = useConfirm();
  const load = () => api.get(`/central/pedidos/${p.id}/qima`).then(setQ).catch((e) => setErro(e.message));
  useEffect(() => { load(); }, [p.id, p.anexo?.id]);
  // decisão depois da importação (a mesma do painel da extensão): concluir ou devolver para correção com o relatório
  const decidir = async (status) => {
    const r = await run(() => api.post(`/central/pedidos/${p.id}/qima/decisao`, { status }), status === 'feito' ? 'Concluída · o solicitante recebeu o relatório' : 'Devolvida para correção · o solicitante recebeu o relatório');
    if (r) { onMudou(await api.get(`/pedidos/${p.id}?lado=central`)); load(); }
  };
  const marcar = async (status) => {
    if (status === 'importado' && !await confirmar({ titulo: 'Marcar como importado?', mensagem: `Confirme que o CSV de ${p.codigo} já foi importado nos Dados acumulados do QIMA One.`, confirmar: 'Marcar como importado' })) return;
    const r = await run(() => api.post(`/central/pedidos/${p.id}/qima`, { status }), status === 'importado' ? 'Marcado como importado' : 'Voltou para a fila');
    if (r) { onMudou(r); load(); }
  };
  if (erro) return <><div className="sl-label">Importação no QIMA One</div><Alert>{erro}</Alert></>;
  if (!q) return <><div className="sl-label">Importação no QIMA One</div><Empty>Conferindo a planilha…</Empty></>;
  return (
    <>
      <div className="sl-label">Importação no QIMA One <span className="sl-ml"><SeloQima s={q.status} /></span></div>
      <div className="sl-qima">
        <div className="small">
          <b>{numBr(q.linhas)}</b> linha(s) da planilha <i>{q.planilha}</i>
          {q.importado_em && <span className="muted"> · importado em {fmtDateTime(q.importado_em)} por {q.importado_por}</span>}
        </div>
        {q.relatorio && <RelatorioQima rel={q.relatorio} />}
        {q.relatorio && q.status === 'importado' && ['pendente', 'analise'].includes(p.status) && (() => {
          const corrigir = q.relatorio.total_erros > 0 || q.relatorio.nao_encontradas.length > 0;
          return (
            <div className="sl-qima-decisao">
              <div className="small"><b>Decisão da central:</b> {corrigir ? 'o relatório tem erro; a sugestão é devolver para correção.' : 'o relatório não tem erro; a sugestão é concluir.'}</div>
              <div className="sl-det-botoes">
                <Button className="btn-sm" variant={corrigir ? 'outline' : undefined} onClick={() => decidir('feito')} disabled={busy}><CheckCircle2 size={14} /> Concluir</Button>
                <Button className="btn-sm sl-btn-corr" variant={corrigir ? undefined : 'outline'} onClick={() => decidir('correcao')} disabled={busy}><Undo2 size={14} /> Devolver para correção</Button>
              </div>
            </div>
          );
        })()}
        {q.erros.length > 0 && <Alert>A planilha tem problemas e não gera o CSV: {q.erros.slice(0, 5).join(' ')}</Alert>}
        {q.avisos.length > 0 && <div className="sl-aviso">Aviso: {q.avisos.join(' ')}</div>}
        {q.previa.length > 0 && (
          <div className="sl-scroll sl-scroll-ver">
            <table className="table sl-table sl-table-ver">
              <thead><tr><th>#</th><th>Data</th><th>CNPJ / CPF</th><th>Cidade</th><th>PDR</th><th className="num">Positivo</th><th className="num">Declarado</th><th className="num">Negativo</th><th className="num">Participante</th></tr></thead>
              <tbody>{q.previa.map((l) => (
                <tr key={l.n}><td className="muted small">{l.n}</td><td>{fmtDate(l.data)}</td><td>{l.documento}</td><td>{l.cidade}</td><td className="small">{l.nome || '—'}</td>
                  <td className="num">{num2(l.positivo)}</td><td className="num">{num2(l.declarado)}</td><td className="num">{num2(l.negativo)}</td><td className="num">{num2(l.participante)}</td></tr>
              ))}</tbody>
            </table>
            {q.linhas > q.previa.length && <div className="small muted">Mostrando as primeiras {q.previa.length} de {numBr(q.linhas)} linhas. O CSV tem todas.</div>}
          </div>
        )}
        <div className="sl-det-botoes">
          {q.pronto && <a className="btn btn-outline btn-sm" href={`/api/m/solicitacoes/central/pedidos/${p.id}/qima.csv`}><Download size={14} /> Baixar CSV do QIMA One</a>}
          {q.pronto && q.status !== 'importado' && p.status !== 'cancelado' && <Button className="btn-sm" onClick={() => marcar('importado')} disabled={busy}><Upload size={14} /> Marcar como importado</Button>}
          {q.status === 'importado' && <Button variant="outline" className="btn-sm" onClick={() => marcar('aguardando')} disabled={busy}><RotateCcw size={14} /> Voltar para a fila</Button>}
        </div>
        <p className="small muted sl-m0">O CSV já sai no formato do "Importar" dos Dados acumulados (UTF-8, separador ";", colunas na ordem do modelo).</p>
      </div>
    </>
  );
}

const COLUNAS = [
  { k: 'pendente', titulo: 'Pendentes', cls: 'pend', f: (p) => p.status === 'pendente' },
  { k: 'analise', titulo: 'Em análise', cls: 'anal', f: (p) => p.status === 'analise' },
  { k: 'correcao', titulo: 'Aguardando solicitante', cls: 'corr', f: (p) => p.status === 'correcao' },
  { k: 'feito', titulo: 'Feitos', cls: 'feit', f: (p) => ['feito', 'cancelado'].includes(p.status) },
];

function Detalhe({ api, id, onClose, onMudou }) {
  const [p, setP] = useState(null);
  const [t, setT] = useState('');
  const [run, busy] = useAction();
  const confirmar = useConfirm();
  const load = () => api.get(`/pedidos/${id}?lado=central`).then((x) => { setP(x); onMudou(); });
  useEffect(() => { load(); }, [id]);
  const mudar = async (status, msgOk) => {
    if (status === 'correcao' && !t.trim()) return run(async () => { throw new Error('Escreva o que está errado para o solicitante corrigir.'); });
    if (status === 'feito' && !await confirmar({ titulo: `Concluir ${p.codigo}?`, mensagem: `O solicitante recebe um e-mail avisando que foi feito.${t.trim() ? '' : '\nSem observação.'}`, confirmar: 'Concluir' })) return;
    const r = await run(() => api.post(`/central/pedidos/${p.id}/status`, { status, mensagem: t }), msgOk);
    if (r) { setP(r); setT(''); onMudou(); }
  };
  return (
    <Modal title={p ? `${p.codigo} · ${p.tipo_label}` : 'Carregando…'} onClose={onClose} wide>
      {!p ? <Empty>Carregando…</Empty> : (
        <div className="sl-det">
          <div className="sl-det-dados">
            <div className="sl-det-status"><Status p={p} />{p.responsavel_nome && <span className="small muted"><User size={13} /> {p.responsavel_nome}</span>}</div>
            <DadosPedido p={p} central />
            {p.tipo === 'acumulado' && p.subtipo === 'insercao' && <PainelQima api={api} p={p} onMudou={(x) => { setP(x); onMudou(); }} />}
          </div>
          <div className="sl-det-lado">
            <Conversa api={api} pedido={p} lado="central" />
            {p.status !== 'cancelado' && (
              <div className="sl-det-acoes">
                <div className="sl-label">Observação / retorno ao solicitante</div>
                <textarea rows={3} value={t} onChange={(e) => setT(e.target.value)} placeholder="Ex.: a linha 3 tem a data errada; a visita V-1020 não existe no sistema…" />
                <div className="sl-det-botoes">
                  {p.status === 'pendente' && <Button variant="outline" onClick={() => mudar('analise', 'Em análise')} disabled={busy}><Play size={15} /> Pegar (em análise)</Button>}
                  {['pendente', 'analise'].includes(p.status) && <Button variant="outline" className="sl-btn-corr" onClick={() => mudar('correcao', 'Devolvida para correção · o solicitante foi avisado')} disabled={busy}><Undo2 size={15} /> Devolver para correção</Button>}
                  {['pendente', 'analise'].includes(p.status) && <Button onClick={() => mudar('feito', 'Concluída · e-mail enviado ao solicitante')} disabled={busy}><CheckCircle2 size={15} /> Concluir</Button>}
                  {p.status === 'correcao' && <Button variant="outline" onClick={() => mudar('analise', 'Voltou para análise')} disabled={busy}><RotateCcw size={15} /> Voltar para análise</Button>}
                  {p.status === 'feito' && <Button variant="outline" onClick={() => mudar('analise', 'Reaberta')} disabled={busy}><RotateCcw size={15} /> Reabrir</Button>}
                </div>
                <p className="small muted sl-m0">"Devolver para correção" exige a explicação, que vai para a conversa e por e-mail. O solicitante corrige e a solicitação volta para Pendentes.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function Quadro({ api }) {
  const [lista, setLista] = useState(null);
  const [busca, setBusca] = useState('');
  const [todos, setTodos] = useState(false);
  const [sel, setSel] = useState(null);
  const [ext, setExt] = useState(false);
  const [base, setBase] = useState(false);
  const load = (automatico = false) => api.get(`/central/pedidos${todos ? '?todos=1' : ''}`, { automatico: automatico === true }).then(setLista);
  useEffect(() => { load(); const i = setInterval(() => load(true), 30000); return () => clearInterval(i); }, [todos]);
  const vis = (lista || []).filter((p) => !busca || norm(`${p.codigo} ${p.solicitante_nome} ${p.tipo_label} ${p.cod_visita || ''} ${p.titulo || ''} ${p.id_carga || ''}`).includes(norm(busca)));
  return (
    <>
      <PageHeader title="Central Harvest" subtitle="Os cards andam de Pendente para Em análise e Feitos. Achou erro? Devolva para correção com a explicação." back="/"
        actions={<>
          <Button variant="outline" onClick={() => setBase(true)}><FileSpreadsheet size={15} /> Base de acumulados</Button>
          <Button variant="outline" onClick={() => setExt(true)}><Upload size={15} /> Extensão QIMA One</Button>
          <Button variant="outline" onClick={() => { window.location.href = '/api/m/solicitacoes/central/exportar'; }}><FileSpreadsheet size={15} /> Excel</Button>
        </>} />
      <div className="sl-busca-bar">
        <label className="sl-busca"><Search size={16} /><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por número, solicitante, tipo, código da visita, carga ou título" /></label>
        <label className="check small"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Feitos antigos (mais de 60 dias)</label>
      </div>
      {lista === null ? <Empty>Carregando…</Empty> : (
        <div className="sl-quadro">
          {COLUNAS.map((c) => {
            const itens = vis.filter(c.f);
            return (
              <div key={c.k} className={`sl-col sl-col-${c.cls}`}>
                <div className="sl-col-head">{c.titulo} <b>{itens.length}</b></div>
                <div className="sl-col-itens">
                  {!itens.length ? <div className="muted small sl-vazio">Nenhuma</div> : itens.map((p) => (
                    <button key={p.id} className={`sl-card ${p.msgs_solicitante ? 'nova' : ''}`} onClick={() => setSel(p.id)}>
                      <div className="sl-card-top"><b>{p.codigo}</b>{p.msgs_solicitante > 0 && <span className="sl-nova-msg"><MessageSquare size={12} /> {p.msgs_solicitante}</span>}</div>
                      <div>{p.solicitante_nome}</div>
                      <div className="small muted">{fmtDate(p.created_at)} · {p.tipo_label}</div>
                      {(p.cod_visita || p.titulo || p.linhas_qtd > 0) && <div className="small">{p.cod_visita ? `Visita ${p.cod_visita}` : p.titulo || `${p.linhas_qtd} linha(s)`}{p.anexo ? ' · 📎' : ''}</div>}
                      {p.status === 'cancelado' && <span className="sl-st sl-st-cinza">Cancelado</span>}
                      {p.qima_status && p.status !== 'cancelado' && <div><SeloQima s={p.qima_status} /></div>}
                      {p.responsavel_nome && p.status !== 'pendente' && <div className="small muted">com {p.responsavel_nome}</div>}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {sel && <Detalhe api={api} id={sel} onClose={() => { setSel(null); load(); }} onMudou={() => window.dispatchEvent(new Event('qh:atualizar'))} />}
      {ext && <ConectarExtensao onClose={() => setExt(false)} />}
      {base && <BaseAcumulados onClose={() => setBase(false)} />}
    </>
  );
}

function Projetos({ api }) {
  const [lista, setLista] = useState(null);
  const [nome, setNome] = useState('');
  const [run, busy] = useAction();
  const load = () => api.get('/central/projetos').then(setLista);
  useEffect(() => { load(); }, []);
  const add = async () => { if (await run(() => api.post('/central/projetos', { nome }), 'Projeto adicionado')) { setNome(''); load(); } };
  return (
    <>
      <PageHeader title="Projetos" subtitle="Projetos que aparecem no formulário de nova solicitação." back="/" />
      <Card className="sl-proj">
        <div className="sl-proj-add"><input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Novo projeto" onKeyDown={(e) => e.key === 'Enter' && nome.trim() && add()} />
          <Button onClick={add} disabled={busy || !nome.trim()}><Plus size={15} /> Adicionar</Button></div>
        {!lista ? <Empty>Carregando…</Empty> : (
          <ul className="sl-proj-lista">
            {lista.map((p) => (
              <li key={p.id} className={p.ativo ? '' : 'inativo'}><b>{p.nome}</b>
                <button className="sl-link" onClick={async () => { if (await run(() => api.put(`/central/projetos/${p.id}`, { ativo: !p.ativo }), p.ativo ? 'Desativado' : 'Reativado')) load(); }}>{p.ativo ? 'Desativar' : 'Reativar'}</button></li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export default function Central(props) {
  return (
    <Routes>
      <Route index element={<Quadro {...props} />} />
      <Route path="projetos" element={<Projetos {...props} />} />
    </Routes>
  );
}
