// Meus equipamentos: o estoque do líder. Aqui ele coloca cada item na mão de um auditor, traz de volta,
// pede troca ou devolução (o Administrativo confirma e o item volta ao estoque) e gera os termos (o dele, com o estoque inteiro, e o de cada pessoa).
import { useEffect, useMemo, useState } from 'react';
import { FileText, Files, Repeat, Undo2 } from 'lucide-react';
import { Button, Card, Empty, FiltroSelect, PageHeader, fmtDateTime, norm, useAction, useConfirm } from '@hub';
import { Kpi, Status } from './shared.jsx';
import { avisoPacote, baixarPacote } from './pacote.js';

const pdfUrl = (id) => `/api/m/equipamentos/termos/${id}/pdf`;
const SITUACOES = [{ value: 'livre', label: 'Comigo (sem anexar)' }, { value: 'anexado', label: 'Anexado a alguém' }];

export default function MeusEquipamentos({ api }) {
  const [d, setD] = useState(null);
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState('');
  const [situacao, setSituacao] = useState('');
  const [run, busy] = useAction();
  const confirmar = useConfirm();
  const load = () => api.get('/meus-equipamentos').then(setD);
  useEffect(() => { load(); }, []);

  const itens = d?.itens || [];
  const pessoas = d ? [...d.responsaveis, ...d.sem_equipamento] : [];
  const pessoaDe = (chave) => pessoas.find((p) => p.chave === chave);
  const nomeDe = (e) => (e.com ? pessoaDe(e.com)?.nome || e.colaborador : '');
  const tipos = useMemo(() => [...new Set(itens.map((e) => e.tipo))].sort(), [d]);
  const vis = itens.filter((e) => (!busca || norm(`${e.modelo} ${e.patrimonio} ${e.serie || ''} ${nomeDe(e)}`).includes(norm(busca)))
    && (!tipo || e.tipo === tipo) && (!situacao || (situacao === 'livre') === !e.com));

  const acao = async (fn, ok) => { await run(fn, ok); load(); };
  const anexar = (e, chave) => {
    const p = pessoaDe(chave);
    if (e.com === chave) return;
    const destinos = [{ id: e.id, auditor_id: p?.auditor_id || null, nome: p?.tipo === 'pessoa' ? p.nome : null }];
    acao(() => api.post('/meus-equipamentos/anexar', { destinos }), (r) => (r.termos.length ? `Anexado. Termo(s): ${r.termos.map((t) => `${t.numero} ${t.nome}`).join(', ')}` : 'Equipamento de volta com você'));
  };
  const trocar = (e) => acao(() => api.post('/responsaveis/troca', { ids: [e.id] }), 'Troca criada como rascunho em Solicitações');
  const devolver = async (e) => {
    if (await confirmar({ titulo: `Devolver ${e.patrimonio}?`, mensagem: `${e.tipo} ${e.modelo}. O Administrativo é avisado e, quando confirmar o recebimento, o equipamento volta ao estoque.`, confirmar: 'Pedir devolução' })) {
      acao(() => api.post('/responsaveis/devolver', { ids: [e.id] }), 'Devolução enviada ao Administrativo para confirmação');
    }
  };
  const meuTermo = async () => { if (await run(() => api.post('/termos', { estoque: true }), (t) => `Termo ${t.numero} gerado com o estoque inteiro`)) load(); };
  const termoDe = async (e) => { await run(() => baixarPacote(api, { ids: [e.id] }, '/responsaveis/termos'), avisoPacote); load(); };
  const todosTermos = async () => { await run(() => baixarPacote(api, {}), avisoPacote); load(); };

  return (
    <>
      <PageHeader title="Meus equipamentos" subtitle="Tudo o que está sob sua responsabilidade: coloque na mão dos auditores, troque, devolva e gere os termos." back="/"
        actions={<>
          <Button variant="outline" onClick={todosTermos} disabled={busy || !itens.length}><Files size={15} /> Um termo por pessoa (PDF)</Button>
          {d?.estoque
            ? <a className="btn btn-primary" href={pdfUrl(d.estoque.id)} target="_blank" rel="noreferrer"><FileText size={15} /> Meu termo {d.estoque.numero} (estoque inteiro)</a>
            : <Button onClick={meuTermo} disabled={busy || !itens.length}><FileText size={15} /> Gerar meu termo (estoque inteiro)</Button>}
        </>} />
      <div className="eq-kpis">
        <Kpi rotulo="Total sob minha responsabilidade" valor={itens.length} ativo={!situacao} onClick={() => setSituacao('')} />
        <Kpi rotulo="Comigo (sem anexar)" valor={itens.filter((e) => !e.com).length} ativo={situacao === 'livre'} onClick={() => setSituacao(situacao === 'livre' ? '' : 'livre')} />
        <Kpi rotulo="Anexados a alguém" valor={itens.filter((e) => e.com).length} ativo={situacao === 'anexado'} onClick={() => setSituacao(situacao === 'anexado' ? '' : 'anexado')} />
        <Kpi rotulo="Devolução pendente" valor={itens.filter((e) => e.status === 'devolucao_pendente').length} />
      </div>
      <div className="eq-filtros">
        <label className="kit-filtro eq-busca"><span>Buscar</span><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Modelo, patrimônio, série ou pessoa" /></label>
        <FiltroSelect label="Tipo" value={tipo} onChange={setTipo} options={tipos} />
        <FiltroSelect label="Situação" value={situacao} onChange={setSituacao} options={SITUACOES} />
      </div>
      {d && !d.tem_auditores && <p className="small muted">Você ainda não tem auditores em Administração › Hierarquia. Peça o cadastro ao administrador.</p>}
      <Card className="eq-card-tabela">
        {!d ? <Empty>Carregando…</Empty> : !vis.length ? <Empty>{itens.length ? 'Nenhum equipamento neste filtro.' : 'Você ainda não recebeu equipamentos.'}</Empty> : (
          <table className="table eq-table" style={{ minWidth: 1050 }}>
            <thead><tr><th>Tipo</th><th>Modelo</th><th>Patrimônio</th><th>Nº série / IMEI</th><th>Anexado</th><th>Com quem</th><th>Status</th><th /></tr></thead>
            <tbody>
              {vis.map((e) => (
                <tr key={e.id}>
                  <td>{e.tipo}</td>
                  <td>{e.modelo}{(e.headset || e.kit) && <div className="small muted">+ {[e.headset && `Headset: ${e.headset}`, e.kit && `Teclado e mouse: ${e.kit}`].filter(Boolean).join(' · ')}</div>}</td>
                  <td className="cell-strong">{e.patrimonio}</td>
                  <td>{e.serie || '-'}</td>
                  <td><span className={`eq-st eq-st-${e.com ? 'verde' : 'cinza'}`}>{e.com ? 'Anexado' : 'Comigo'}</span></td>
                  <td>
                    <select className="eq-com" value={e.com} disabled={busy || e.status !== 'em_uso'} onChange={(ev) => anexar(e, ev.target.value)} aria-label={`Com quem fica ${e.patrimonio}`}>
                      {pessoas.map((p) => <option key={p.chave} value={p.chave}>{p.tipo === 'lider' ? 'Comigo' : [p.nome, p.detalhe].filter(Boolean).join(' · ')}</option>)}
                    </select>
                  </td>
                  <td><Status s={e.status} label={e.status === 'em_uso' ? 'Em uso' : 'Devolução pendente'} />
                    {e.status === 'devolucao_pendente' && <div className="small muted">Aguardando o Administrativo</div>}</td>
                  <td className="eq-acoes">
                    <Button variant="outline" className="btn-sm" onClick={() => termoDe(e)} disabled={busy} title="Termo de quem está com este equipamento"><FileText size={13} /> Termo</Button>
                    <Button variant="outline" className="btn-sm" onClick={() => trocar(e)} disabled={busy}><Repeat size={13} /> Trocar</Button>
                    {e.status === 'em_uso' && <Button variant="outline" className="btn-sm" onClick={() => devolver(e)} disabled={busy}><Undo2 size={13} /> Devolver</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {d?.termos.length > 0 && (
        <details className="eq-termos">
          <summary>Termos já gerados ({d.termos.length})</summary>
          <ul>{d.termos.map((t) => <li key={t.id} className="small"><a href={pdfUrl(t.id)} target="_blank" rel="noreferrer">{t.numero}</a> · {t.nome} · {fmtDateTime(t.created_at)}</li>)}</ul>
        </details>
      )}
    </>
  );
}
