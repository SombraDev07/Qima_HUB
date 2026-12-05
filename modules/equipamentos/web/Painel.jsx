// Painel do líder: o que está com ele, o que ele passou a cada auditor e os termos de responsabilidade.
// Usado ao lado das solicitações (Operação) e na janela "Termos" do Administrativo (somente consulta).
import { useEffect, useState } from 'react';
import { Files, FileText, Undo2, UserRoundPlus } from 'lucide-react';
import { Button, Card, Empty, fmtDateTime, useAction } from '@hub';
import { useSelecao } from './shared.jsx';
import { avisoPacote, baixarPacote } from './pacote.js';

const pdfUrl = (id) => `/api/m/equipamentos/termos/${id}/pdf`;

function Item({ e, children }) {
  return (
    <li className="eq-pi">
      {children}
      <div>
        <b>{e.tipo}</b> {e.modelo}
        <div className="small muted">{e.patrimonio}{e.status === 'devolucao_pendente' ? ' · devolução pendente' : ''}</div>
        {e.headset && <div className="small eq-peca">+ Headset: {e.headset}</div>}
        {e.kit && <div className="small eq-peca">+ Teclado e mouse: {e.kit}</div>}
      </div>
    </li>
  );
}

/** Link do termo em dia, ou botão para gerar quando ainda não existe ou os equipamentos mudaram. */
function Termo({ termo, gerar, busy }) {
  return termo
    ? <a className="btn btn-outline btn-sm" href={pdfUrl(termo.id)} target="_blank" rel="noreferrer"><FileText size={13} /> Termo {termo.numero}</a>
    : <Button variant="outline" className="btn-sm" onClick={gerar} disabled={busy}><FileText size={13} /> Gerar termo</Button>;
}

/** liderId: o Administrativo consultando um líder. versao: muda quando a tela ao lado altera algo. */
export default function PainelLider({ api, liderId, versao, onMudou }) {
  const [p, setP] = useState(null);
  const [auditor, setAuditor] = useState('');
  const { sel, alternar, limpar } = useSelecao();
  const [run, busy] = useAction();
  const meu = !liderId;
  const load = () => api.get(meu ? '/painel' : `/central/lider/${liderId}`).then(setP);
  useEffect(() => { setP(null); limpar(); load(); }, [liderId]);
  useEffect(() => { if (p) load(); }, [versao]);

  const gerar = async (auditorId, nome) => { if (await run(() => api.post('/termos', { lider_id: liderId, auditor_id: auditorId, nome }), (t) => `Termo ${t.numero} gerado para ${t.nome}`)) load(); };
  const todos = async () => { if (await run(() => baixarPacote(api, { lider_id: liderId }), avisoPacote)) load(); };
  const vincular = async (lista, auditorId) => {
    const ok = await run(() => api.post('/painel/vincular', { ids: lista, auditor_id: auditorId }),
      (r) => (r.termos.length ? `Termo ${r.termos[0].numero} gerado para ${r.termos[0].nome}` : 'Equipamento de volta com você'));
    if (ok) { limpar(); setAuditor(''); load(); onMudou?.(); }
  };

  if (!p) return <Card className="eq-painel"><Empty>Carregando…</Empty></Card>;
  // só o que está em uso e ainda visível entra na ação (a seleção pode ter itens que já saíram)
  const passaveis = [...p.comigo.itens, ...p.outros].filter((e) => e.status === 'em_uso');
  const marcados = passaveis.filter((e) => sel.has(e.id)).map((e) => e.id);
  const caixa = (e) => meu && e.status === 'em_uso' && <input type="checkbox" checked={sel.has(e.id)} onChange={() => alternar(e.id)} aria-label={`Selecionar ${e.patrimonio}`} />;

  return (
    <Card className="eq-painel">
      <section>
        <div className="eq-ps-top">
          <h3>{meu ? 'Comigo' : `Com ${p.lider?.nome || 'o líder'}`} ({p.comigo.itens.length})</h3>
          {p.comigo.itens.length > 0 && <Termo termo={p.comigo.termo} gerar={() => gerar(null)} busy={busy} />}
        </div>
        {p.comigo.itens.length ? <ul>{p.comigo.itens.map((e) => <Item key={e.id} e={e}>{caixa(e)}</Item>)}</ul>
          : <p className="small muted eq-m0">Nenhum equipamento em uso {meu ? 'com você' : 'com o líder'}.</p>}
      </section>

      {p.pessoas.length > 0 && (
        <section>
          <div className="eq-ps-top"><h3>Com outras pessoas ({p.outros.length})</h3></div>
          {p.pessoas.map((x) => (
            <div key={x.nome} className="eq-aud">
              <div className="eq-ps-top"><b>{x.nome}</b><Termo termo={x.termo} gerar={() => gerar(null, x.nome)} busy={busy} /></div>
              <ul>{x.itens.map((e) => <Item key={e.id} e={e}>{caixa(e)}</Item>)}</ul>
            </div>
          ))}
        </section>
      )}

      {meu && passaveis.length > 0 && (
        <div className="eq-passar">
          <select value={auditor} onChange={(e) => setAuditor(e.target.value)} aria-label="Auditor">
            <option value="">{p.disponiveis.length ? 'Escolha o auditor…' : 'Nenhum auditor na Hierarquia'}</option>
            {p.disponiveis.map((a) => <option key={a.id} value={a.id}>{[a.nome, a.funcao, a.cidade].filter(Boolean).join(' · ')}</option>)}
          </select>
          <Button className="btn-sm" disabled={busy || !auditor || !marcados.length} onClick={() => vincular(marcados, Number(auditor))}>
            <UserRoundPlus size={14} /> Passar {marcados.length || ''} ao auditor
          </Button>
        </div>
      )}

      <section>
        <div className="eq-ps-top"><h3>Com auditores ({p.auditores.reduce((n, a) => n + a.itens.length, 0)})</h3></div>
        {!p.auditores.length && <p className="small muted eq-m0">{p.disponiveis.length ? 'Nenhum equipamento passado a auditores.' : `Nenhum auditor vinculado ${meu ? 'a você' : 'a este líder'} em Administração › Hierarquia.`}</p>}
        {p.auditores.map((a) => (
          <div key={a.id} className="eq-aud">
            <div className="eq-ps-top"><b>{a.nome}</b>{a.itens.length ? <Termo termo={a.termo} gerar={() => gerar(a.id)} busy={busy} /> : <span className="small muted">sem equipamentos</span>}</div>
            {a.itens.length > 0 && <ul>
              {a.itens.map((e) => (
                <Item key={e.id} e={e}>
                  {meu && e.status === 'em_uso' && <button type="button" className="eq-ico" title="Voltar para mim" aria-label={`Voltar ${e.patrimonio} para mim`} disabled={busy} onClick={() => vincular([e.id], null)}><Undo2 size={14} /></button>}
                </Item>
              ))}
            </ul>}
          </div>
        ))}
      </section>

      {(p.comigo.itens.length > 0 || p.outros.length > 0 || p.auditores.some((a) => a.itens.length)) && (
        <Button className="btn-sm" onClick={todos} disabled={busy}><Files size={14} /> Gerar todos os termos (PDF)</Button>
      )}

      {p.termos.length > 0 && (
        <details>
          <summary>Termos já gerados ({p.termos.length})</summary>
          <ul>{p.termos.map((t) => <li key={t.id} className="small"><a href={pdfUrl(t.id)} target="_blank" rel="noreferrer">{t.numero}</a> · {t.nome} · {fmtDateTime(t.created_at)}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}
