// Telas da Central: painel das passagens, pedidos (aceitar, recusar, controlar cada passagem e concluir) e configurações (BUs).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Check, XCircle, Upload, CheckCircle2, RotateCcw, Save, Plus, Copy, Ban } from 'lucide-react';
import {
  Alert, Badge, Button, Card, Empty, Field, Modal, PageHeader, useAction, useConfirm, useToast, uploadArquivo,
  fmtDate, fmtDateTime, fmtCpf, norm, money, parseMoney,
} from '@hub';
import {
  TRANSPORTE, STATUS_PASSAGEM, PASSAGEM_POR_PEDIDO, StatusBadge, StatusPassagem, IconeTransporte, ResumoViagem, TabelaPassageiros, Passagens, Historico,
  trecho, fmtTel,
} from './shared.jsx';

const ABAS = [
  { key: 'pendente', label: 'Novos', filtro: (p) => p.status === 'pendente' },
  { key: 'agendando', label: 'Em agendamento', filtro: (p) => p.status === 'agendando' },
  { key: 'agendado', label: 'Agendados', filtro: (p) => p.status === 'agendado' },
  { key: 'encerrados', label: 'Recusados e cancelados', filtro: (p) => ['recusado', 'cancelado'].includes(p.status) },
];

// =========================================================================== painel das passagens
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PERIODOS = [
  { key: 'mes', label: 'Este mês', faixa: (h) => [iso(new Date(h.getFullYear(), h.getMonth(), 1)), iso(new Date(h.getFullYear(), h.getMonth() + 1, 0))] },
  { key: 'mes_passado', label: 'Mês passado', faixa: (h) => [iso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))] },
  { key: 'ano', label: 'Este ano', faixa: (h) => [`${h.getFullYear()}-01-01`, `${h.getFullYear()}-12-31`] },
  { key: 'tudo', label: 'Tudo', faixa: () => ['', ''] },
  { key: 'outro', label: 'Escolher datas…', faixa: null },
];
const KPIS = [
  { key: 'cotacao', label: 'Em cotação' },
  { key: 'comprado', label: 'Compradas' },
  { key: 'embarcado', label: 'Embarcadas' },
  { key: 'noshow', label: 'Perdidas (no-show)' },
  { key: 'cancelado', label: 'Canceladas' },
];

function Painel({ api }) {
  const [periodo, setPeriodo] = useState(() => { try { return sessionStorage.getItem('vg-cen-periodo') || 'mes'; } catch { return 'mes'; } });
  const [datas, setDatas] = useState({ de: '', ate: '' });
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const p = PERIODOS.find((x) => x.key === periodo) || PERIODOS[0];
  const [de, ate] = p.faixa ? p.faixa(new Date()) : [datas.de, datas.ate];
  useEffect(() => { try { sessionStorage.setItem('vg-cen-periodo', periodo); } catch { /* sem armazenamento */ } }, [periodo]);
  useEffect(() => {
    if (de && ate && de > ate) { setErro('A data inicial é depois da final.'); return; }
    setErro('');
    const qs = new URLSearchParams(Object.entries({ de, ate }).filter(([, v]) => v));
    api.get(`/central/painel?${qs}`).then(setDados).catch((e) => setErro(e.message));
  }, [de, ate]);

  return (
    <Card className="vg-painel">
      <div className="vg-painel-top">
        <div>
          <h3 className="vg-h">Passagens</h3>
          <span className="muted small">Pela data de saída da viagem{de || ate ? ` · ${de ? fmtDate(de) : '…'} a ${ate ? fmtDate(ate) : '…'}` : ' · todo o período'}</span>
        </div>
        <div className="vg-painel-periodo">
          <label className="vg-filtro"><span>Período</span>
            <select value={periodo} onChange={(e) => {
              const v = e.target.value;
              if (v === 'outro') setDatas({ de, ate }); // começa do período que estava na tela
              setPeriodo(v);
            }}>
              {PERIODOS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          {periodo === 'outro' && (
            <>
              <label className="vg-filtro"><span>De</span><input type="date" value={datas.de} onChange={(e) => setDatas((d) => ({ ...d, de: e.target.value }))} /></label>
              <label className="vg-filtro"><span>Até</span><input type="date" value={datas.ate} min={datas.de || undefined} onChange={(e) => setDatas((d) => ({ ...d, ate: e.target.value }))} /></label>
            </>
          )}
        </div>
      </div>
      <Alert>{erro}</Alert>
      <div className="vg-kpis">
        {KPIS.map((k) => (
          <div key={k.key} className={`vg-kpi vg-kpi-${k.key}`}>
            <span>{k.label}</span><b>{dados ? dados[k.key] : '…'}</b>
          </div>
        ))}
        <div className="vg-kpi vg-kpi-total">
          <span>Total gasto</span><b>{dados ? money(dados.gasto) : '…'}</b>
          {dados && <small>{dados.cotado ? `cotado ${money(dados.cotado)}` : 'soma do valor pago'}{dados.gasto_noshow ? ` · ${money(dados.gasto_noshow)} em no-show` : ''}</small>}
        </div>
      </div>
    </Card>
  );
}

// =========================================================================== lista
function Pedidos({ api }) {
  const [pedidos, setPedidos] = useState(null);
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState(() => { try { return sessionStorage.getItem('vg-cen-aba') || 'pendente'; } catch { return 'pendente'; } });
  const [busca, setBusca] = useState('');
  const navigate = useNavigate();
  useEffect(() => { api.get('/central/pedidos').then(setPedidos).catch((e) => setErro(e.message)); }, []);
  useEffect(() => { try { sessionStorage.setItem('vg-cen-aba', aba); } catch { /* sem armazenamento */ } }, [aba]);

  const filtro = ABAS.find((a) => a.key === aba) || ABAS[0];
  const comBusca = (pedidos || []).filter((p) => !busca
    || norm(`${p.codigo} ${trecho(p)} ${p.solicitante_nome} ${p.passageiros.map((x) => `${x.nome} ${x.cpf} ${x.localizador || ''}`).join(' ')}`).includes(norm(busca)));
  const visiveis = comBusca.filter(filtro.filtro);
  // resumo das passagens do pedido, ex.: "2 Comprado · 1 Em cotação"
  const resumo = (p) => Object.entries(p.passageiros.reduce((m, x) => (x.status_passagem ? { ...m, [x.status_passagem]: (m[x.status_passagem] || 0) + 1 } : m), {}));

  return (
    <>
      <PageHeader title="Pedidos de viagem" subtitle="Aceite, cote, compre e acompanhe cada passagem" />
      <Painel api={api} />
      <Alert>{erro}</Alert>
      <div className="tabs">
        {ABAS.map((a) => {
          const n = comBusca.filter(a.filtro).length;
          return <button key={a.key} className={aba === a.key ? 'active' : ''} onClick={() => setAba(a.key)}>{a.label}{n > 0 && <span className="vg-count">{n}</span>}</button>;
        })}
      </div>
      <div className="vg-filtros">
        <label className="vg-filtro vg-filtro-grow"><span>Buscar</span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Código, cidade, solicitante, passageiro, CPF ou localizador" />
        </label>
      </div>
      {pedidos === null ? <Empty>Carregando…</Empty> : !visiveis.length ? <Empty>Nenhum pedido aqui.</Empty> : (
        <Card className="table-card">
          <table className="table vg-table">
            <thead><tr><th>Código</th><th>Solicitante</th><th>Trecho</th><th>Transporte</th><th>Saída</th><th>Volta</th><th>Passagens</th><th>Status</th><th /></tr></thead>
            <tbody>
              {visiveis.map((p) => (
                <tr key={p.id} className="vg-click" onClick={() => navigate(`pedido/${p.id}`)}>
                  <td className="cell-strong">{p.codigo}<div className="muted small">{fmtDateTime(p.created_at).slice(0, 10)}</div></td>
                  <td>{p.solicitante_nome}</td>
                  <td>{trecho(p)}</td>
                  <td className="vg-ico"><IconeTransporte t={p.transporte} /> {TRANSPORTE[p.transporte]}</td>
                  <td>{fmtDate(p.data_ida)} <span className="muted small">{p.horario}</span></td>
                  <td>{p.data_volta ? fmtDate(p.data_volta) : <span className="muted">Só ida</span>}</td>
                  <td>
                    {p.passageiros.length}
                    {resumo(p).map(([s, n]) => <div key={s} className="muted small vg-nowrap">{n} {STATUS_PASSAGEM[s]?.label.toLowerCase()}</div>)}
                  </td>
                  <td><StatusBadge s={p.status} /></td>
                  <td className="row-actions"><Button variant="outline" className="btn-sm">Abrir</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

// =========================================================================== detalhe
const paraTela = (v) => (v != null ? Number(v).toFixed(2).replace('.', ',') : '');
const daTela = (v) => (String(v ?? '').trim() === '' ? null : parseMoney(v));
const editsDe = (x) => Object.fromEntries(x.passageiros.map((y) => [y.id, {
  status_passagem: y.status_passagem || '', localizador: y.localizador || '', valor_cotado: paraTela(y.valor_cotado), valor: paraTela(y.valor),
}]));

/** Uma passagem (um passageiro): status, localizador, valores e anexos. */
function CartaoPassagem({ module, pedido, x, e, editavel, onEdit, onAnexar, onRemover, busy, enviando }) {
  const opcoes = PASSAGEM_POR_PEDIDO[pedido.status] || [];
  const lista = e.status_passagem && !opcoes.includes(e.status_passagem) ? [e.status_passagem, ...opcoes] : opcoes;
  const emAgendamento = pedido.status === 'agendando';
  const temCancelamento = x.anexos.some((a) => a.tipo === 'cancelamento');
  return (
    <div className={`vg-passagem vg-passagem-${e.status_passagem || 'nada'}`}>
      <div className="vg-passagem-head">
        <b>{x.nome}</b>
        <StatusPassagem s={x.status_passagem} />
        {x.status_por && <span className="muted small">por {x.status_por}{x.status_at ? ` em ${fmtDateTime(x.status_at)}` : ''}</span>}
      </div>
      {editavel ? (
        <div className="vg-passagem-campos">
          <Field label="Status da passagem">
            <select value={e.status_passagem} onChange={(ev) => onEdit({ status_passagem: ev.target.value })}>
              {!e.status_passagem && <option value="">—</option>}
              {lista.map((s) => <option key={s} value={s} disabled={!opcoes.includes(s)}>{STATUS_PASSAGEM[s]?.label}</option>)}
            </select>
          </Field>
          <Field label="Localizador"><input value={e.localizador} onChange={(ev) => onEdit({ localizador: ev.target.value })} placeholder="Ex.: ABC123" maxLength={40} /></Field>
          <Field label="Valor cotado"><input value={e.valor_cotado} onChange={(ev) => onEdit({ valor_cotado: ev.target.value })} placeholder="0,00" inputMode="decimal" /></Field>
          <Field label={['comprado', 'embarcado', 'noshow'].includes(e.status_passagem) ? 'Valor pago *' : 'Valor pago'}>
            <input value={e.valor} onChange={(ev) => onEdit({ valor: ev.target.value })} placeholder="0,00" inputMode="decimal" />
          </Field>
        </div>
      ) : (
        <div className="vg-passagem-campos vg-passagem-ler">
          <div><span className="muted small">Localizador</span><b>{x.localizador || '—'}</b></div>
          <div><span className="muted small">Valor cotado</span><b>{x.valor_cotado != null ? money(x.valor_cotado) : '—'}</b></div>
          <div><span className="muted small">Valor pago</span><b>{x.valor != null ? money(x.valor) : '—'}</b></div>
        </div>
      )}
      <Passagens module={module} anexos={x.anexos} comTipo vazio={editavel ? null : 'Nenhum anexo.'} busy={busy}
        onRemover={editavel ? onRemover : null} podeRemover={(a) => a.tipo !== 'bilhete' || emAgendamento} />
      {editavel && (
        <div className="vg-passagem-up">
          {emAgendamento && <Button variant="outline" className="btn-sm" onClick={() => onAnexar('bilhete')} disabled={enviando}><Upload size={14} /> Bilhete (PDF)</Button>}
          <Button variant="outline" className="btn-sm" onClick={() => onAnexar('pagamento')} disabled={enviando}><Upload size={14} /> Comprovante de pagamento</Button>
          {(['cancelado', 'noshow'].includes(e.status_passagem) || temCancelamento) && (
            <Button variant="outline" className="btn-sm" onClick={() => onAnexar('cancelamento')} disabled={enviando}><Upload size={14} /> Documento de cancelamento</Button>
          )}
        </div>
      )}
    </div>
  );
}

function Detalhe({ module, api }) {
  const base = `/m/${module.key}/central`;
  const { id } = useParams();
  const toast = useToast();
  const confirmar = useConfirm();
  const [run, busy] = useAction();
  const [p, setP] = useState(null);
  const [erro, setErro] = useState('');
  const [edits, setEdits] = useState({});
  const [obsCentral, setObsCentral] = useState('');
  const [recusa, setRecusa] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const arquivo = useRef();
  const destino = useRef(null); // { passageiro, tipo } do próximo arquivo escolhido

  // manter = recarrega o pedido sem perder o que a pessoa digitou e ainda não salvou (ex.: depois de anexar)
  const aplicar = (x, manter = false) => {
    setP(x);
    setEdits((atual) => (manter ? { ...editsDe(x), ...atual } : editsDe(x)));
    if (!manter) setObsCentral(x.obs_central || '');
  };
  const load = (manter) => api.get(`/pedidos/${id}`).then((x) => aplicar(x, manter)).catch((e) => setErro(e.message));
  useEffect(() => { load(); }, [id]);

  const sujo = useMemo(() => !!p && (p.passageiros.some((y) => {
    const e = edits[y.id] || {};
    return (e.status_passagem || '') !== (y.status_passagem || '') || (e.localizador || '') !== (y.localizador || '')
      || daTela(e.valor) !== (y.valor ?? null) || daTela(e.valor_cotado) !== (y.valor_cotado ?? null);
  }) || obsCentral !== (p.obs_central || '')), [p, edits, obsCentral]);

  if (erro) return <><PageHeader title="Pedido" back={base} /><Alert>{erro}</Alert></>;
  if (!p) return <Empty>Carregando…</Empty>;
  const emAgendamento = p.status === 'agendando';
  const controla = ['agendando', 'agendado'].includes(p.status);
  const todasCanceladas = p.passageiros.every((y) => edits[y.id]?.status_passagem === 'cancelado');
  const soma = (k) => p.passageiros.reduce((s, y) => s + (daTela(edits[y.id]?.[k]) || 0), 0);

  const salvarPassagens = (msg = 'Passagens salvas') => run(async () => {
    const x = await api.put(`/central/pedidos/${p.id}/passagens`, {
      passageiros: p.passageiros.map((y) => {
        const e = edits[y.id] || {};
        return { id: y.id, status_passagem: e.status_passagem || null, localizador: e.localizador, valor: daTela(e.valor), valor_cotado: daTela(e.valor_cotado) };
      }),
      obs_central: obsCentral,
    });
    aplicar(x);
    return x;
  }, msg);

  const aceitar = async () => { const x = await run(() => api.post(`/central/pedidos/${p.id}/aceitar`), 'Pedido aceito: passagens em cotação'); if (x) aplicar(x); };
  const recusar = async () => {
    const x = await run(() => api.post(`/central/pedidos/${p.id}/recusar`, { motivo: recusa }), 'Pedido recusado; o solicitante foi avisado');
    if (x) { aplicar(x); setRecusa(null); }
  };
  const concluir = async () => {
    const pergunta = todasCanceladas
      ? { titulo: `Encerrar ${p.codigo}?`, mensagem: 'Todas as passagens estão canceladas. O pedido fica como Cancelado e o solicitante recebe um e-mail.', confirmar: 'Encerrar pedido', perigo: true }
      : { titulo: `Concluir ${p.codigo}?`, mensagem: 'O pedido fica como Agendado e o solicitante recebe um e-mail para ver os bilhetes.', confirmar: 'Concluir' };
    if (!await confirmar(pergunta)) return;
    if (sujo && !await salvarPassagens(null)) return;
    const x = await run(() => api.post(`/central/pedidos/${p.id}/concluir`), todasCanceladas ? 'Pedido encerrado; o solicitante foi avisado' : 'Viagem agendada; o solicitante foi avisado');
    if (x) aplicar(x);
  };
  const reabrir = async () => {
    if (!await confirmar({ titulo: `Reabrir ${p.codigo}?`, mensagem: 'Volta para "Em agendamento" para trocar bilhetes ou voltar uma passagem à cotação. O solicitante não é avisado.', confirmar: 'Reabrir' })) return;
    if (sujo && !await salvarPassagens(null)) return;
    const x = await run(() => api.post(`/central/pedidos/${p.id}/reabrir`), 'Agendamento reaberto');
    if (x) aplicar(x);
  };
  const escolherArquivo = (passageiro, tipo) => { destino.current = { passageiro, tipo }; arquivo.current.click(); };
  const enviarArquivos = async (files) => {
    const d = destino.current;
    if (!d) return;
    setEnviando(true);
    try {
      for (const f of files) await uploadArquivo(`/api/m/${module.key}/central/passagens/${d.passageiro.id}/anexos`, f, { tipo: d.tipo });
      toast(files.length > 1 ? `${files.length} arquivos anexados` : 'Arquivo anexado');
    } catch (e) { toast(e.message, 'erro'); }
    setEnviando(false);
    load(true);
  };
  const remover = async (a) => {
    if (!await confirmar({ titulo: 'Remover este anexo?', mensagem: a.nome, confirmar: 'Remover', perigo: true })) return;
    if (await run(() => api.del(`/central/anexos/${a.id}`), 'Anexo removido')) load(true);
  };
  const copiar = () => {
    const linhas = p.passageiros.map((x) => [x.nome, fmtCpf(x.cpf), x.rg, fmtDate(x.nascimento), x.email, fmtTel(x.telefone), x.bu, x.poltrona || ''].join('\t'));
    navigator.clipboard?.writeText(['Nome\tCPF\tRG\tNascimento\tE-mail\tTelefone\tBU\tPoltrona', ...linhas].join('\n'))
      .then(() => toast('Dados dos passageiros copiados (cole no Excel ou no site da companhia)'), () => toast('Não foi possível copiar', 'erro'));
  };

  return (
    <>
      <PageHeader title={p.codigo} subtitle={`${p.solicitante_nome} · ${trecho(p)}`} back={base}
        actions={<div className="tags">
          <StatusBadge s={p.status} />
          {p.status === 'pendente' && <Button onClick={aceitar} disabled={busy}><Check size={15} /> Aceitar</Button>}
          {['pendente', 'agendando'].includes(p.status) && <Button variant="danger" onClick={() => setRecusa('')} disabled={busy}><XCircle size={15} /> Recusar</Button>}
          {p.status === 'agendado' && <Button variant="outline" onClick={reabrir} disabled={busy}><RotateCcw size={15} /> Reabrir</Button>}
        </div>} />
      {p.status === 'recusado' && <Alert kind="warning">Recusado: {p.motivo_recusa}</Alert>}
      {p.status === 'cancelado' && <Alert kind="warning">{p.cancelado_por === 'central' ? 'Encerrado pela central: todas as passagens foram canceladas.' : 'Cancelado pelo solicitante.'}</Alert>}
      {p.status === 'agendado' && <Alert kind="success">Agendado por {p.agendado_por}{p.valor_total != null ? ` · total pago ${money(p.valor_total)}` : ''}. Depois da viagem, marque cada passagem como embarcada ou perdida (no-show).</Alert>}

      <ResumoViagem p={p} />

      <div className="vg-section vg-section-row">
        <h3>Passageiros ({p.passageiros.length})</h3>
        <Button variant="outline" className="btn-sm" onClick={copiar}><Copy size={14} /> Copiar dados</Button>
      </div>
      <TabelaPassageiros passageiros={p.passageiros} mostrarStatus={!controla && p.passageiros.some((y) => y.status_passagem)} />

      {(controla || p.passageiros.some((y) => y.status_passagem)) && (
        <>
          <h3 className="vg-section">Passagens</h3>
          <input ref={arquivo} type="file" accept="application/pdf,image/*" multiple hidden
            onChange={(e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) enviarArquivos(fs); }} />
          <div className="vg-passagens">
            {p.passageiros.map((y) => (
              <CartaoPassagem key={y.id} module={module} pedido={p} x={y} e={edits[y.id] || {}} editavel={controla} busy={busy} enviando={enviando}
                onEdit={(v) => setEdits((e) => ({ ...e, [y.id]: { ...e[y.id], ...v } }))}
                onAnexar={(tipo) => escolherArquivo(y, tipo)} onRemover={remover} />
            ))}
          </div>
          {controla && (
            <p className="muted small vg-totais">
              Cotado: <b>{money(soma('valor_cotado'))}</b> · Pago: <b>{money(soma('valor'))}</b>
              {soma('valor_cotado') > 0 && soma('valor') > 0 && <> · Diferença: <b>{money(soma('valor') - soma('valor_cotado'))}</b></>}
            </p>
          )}
          {p.anexos.length > 0 && (
            <Card>
              <p className="muted small vg-m0 vg-mb">Anexados ao pedido todo</p>
              <Passagens module={module} anexos={p.anexos} onRemover={emAgendamento ? remover : null} busy={busy} />
            </Card>
          )}
          {controla ? (
            <Card className="vg-mt">
              <Field label="Observação para o solicitante"><textarea rows={2} value={obsCentral} onChange={(e) => setObsCentral(e.target.value)} placeholder="Opcional (ex.: embarque no portão 3)" /></Field>
            </Card>
          ) : p.obs_central && <p className="vg-m0"><b>Observação:</b> {p.obs_central}</p>}
          {controla && (
            <div className="vg-form-actions">
              <Button variant="outline" onClick={() => salvarPassagens()} disabled={busy || !sujo}><Save size={15} /> Salvar</Button>
              {emAgendamento && (todasCanceladas
                ? <Button variant="danger" onClick={concluir} disabled={busy || enviando}><Ban size={15} /> Encerrar pedido (todas canceladas)</Button>
                : <Button onClick={concluir} disabled={busy || enviando}><CheckCircle2 size={15} /> Concluir agendamento</Button>)}
            </div>
          )}
        </>
      )}

      <Historico itens={p.historico} />

      {recusa !== null && (
        <Modal title={`Recusar ${p.codigo}`} onClose={() => setRecusa(null)}
          footer={<><Button variant="outline" onClick={() => setRecusa(null)}>Voltar</Button><Button variant="danger" onClick={recusar} disabled={busy || !recusa.trim()}>Recusar</Button></>}>
          <p className="vg-m0">O solicitante recebe o motivo por e-mail e pode corrigir e reenviar.</p>
          <Field label="Motivo *"><textarea rows={3} autoFocus value={recusa} onChange={(e) => setRecusa(e.target.value)} /></Field>
        </Modal>
      )}
    </>
  );
}

// =========================================================================== configurações
function Config({ api }) {
  const [bus, setBus] = useState(null);
  const [nova, setNova] = useState('');
  const [run, busy] = useAction();
  const load = () => api.get('/central/bus').then(setBus);
  useEffect(() => { load(); }, []);
  const adicionar = async () => { if (await run(() => api.post('/central/bus', { nome: nova }), 'BU adicionada')) { setNova(''); load(); } };
  const alternar = async (b) => { if (await run(() => api.put(`/central/bus/${b.id}`, { ativo: !b.ativo }))) load(); };
  return (
    <>
      <PageHeader title="Configurações" subtitle="BUs que aparecem no pedido de viagem" />
      <Card>
        <div className="form-grid">
          <div className="vg-busca-top">
            <input value={nova} onChange={(e) => setNova(e.target.value)} placeholder="Nome da BU, ex.: Consumer Products (CP)" onKeyDown={(e) => e.key === 'Enter' && nova.trim() && adicionar()} />
            <Button onClick={adicionar} disabled={busy || !nova.trim()}><Plus size={15} /> Adicionar</Button>
          </div>
          {bus === null ? <Empty>Carregando…</Empty> : (
            <ul className="vg-bus">
              {bus.map((b) => (
                <li key={b.id}>
                  <span className={b.ativo ? '' : 'muted'}>{b.nome}</span>
                  {!b.ativo && <Badge tone="muted">Inativa</Badge>}
                  <span style={{ flex: 1 }} />
                  <Button variant="outline" className="btn-sm" onClick={() => alternar(b)} disabled={busy}>{b.ativo ? 'Desativar' : 'Ativar'}</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </>
  );
}

export default function Central(props) {
  return (
    <Routes>
      <Route index element={<Pedidos {...props} />} />
      <Route path="pedido/:id" element={<Detalhe {...props} />} />
      <Route path="config" element={<Config {...props} />} />
    </Routes>
  );
}
