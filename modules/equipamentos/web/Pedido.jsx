// O líder abre o próprio pedido: vê o que o Administrativo anexou, passa cada equipamento a um auditor
// e gera os termos (um a um ou o pacote com todos).
import { useEffect, useState } from 'react';
import { FileText, Files, Save } from 'lucide-react';
import { Button, Empty, Modal, useAction } from '@hub';
import { Status } from './shared.jsx';
import { avisoPacote, baixarPacote } from './pacote.js';

const pdfUrl = (id) => `/api/m/equipamentos/termos/${id}/pdf`;
const OUTRO = 'outro'; // está com um nome que não é auditor: continua assim até o líder escolher

const atual = (e) => (e.auditor_id ? String(e.auditor_id) : e.com_lider ? '' : OUTRO);

export default function PedidoEquipamentos({ api, id, onClose, onMudou }) {
  const [d, setD] = useState(null);
  const [escolha, setEscolha] = useState({}); // equipamento → '' (comigo) ou id do auditor
  const [run, busy] = useAction();
  const load = () => api.get(`/solicitacoes/${id}/equipamentos`).then((r) => { setD(r); setEscolha({}); });
  useEffect(() => { load(); }, [id]);

  const s = d?.solicitacao;
  const emUso = d?.itens.filter((e) => e.status === 'em_uso') || [];
  const mudancas = emUso.filter((e) => e.id in escolha && escolha[e.id] !== atual(e)).map((e) => ({ id: e.id, auditor_id: Number(escolha[e.id]) || null }));
  const anexar = () => api.post(`/solicitacoes/${id}/auditores`, { destinos: mudancas });
  const depois = () => { load(); onMudou(); };

  const salvar = async () => {
    const ok = await run(anexar, (r) => (r.termos.length ? `Anexado. Termo(s) gerado(s): ${r.termos.map((t) => `${t.numero} ${t.nome}`).join(', ')}` : 'Equipamentos atualizados'));
    if (ok) depois();
  };
  const gerarTodos = async () => {
    const ok = await run(async () => { if (mudancas.length) await anexar(); return baixarPacote(api, { solicitacao_id: id }); }, avisoPacote);
    depois();
    return ok;
  };
  const gerar = async (auditorId) => { if (await run(() => api.post('/termos', { auditor_id: auditorId }), (t) => `Termo ${t.numero} gerado para ${t.nome}`)) load(); };

  return (
    <Modal title={s ? `${s.codigo} · equipamentos recebidos` : 'Carregando…'} onClose={onClose} wide
      footer={d && (<>
        <Button variant="outline" onClick={onClose}>Fechar</Button>
        <Button variant="outline" onClick={salvar} disabled={busy || !mudancas.length}><Save size={15} /> Anexar aos auditores</Button>
        <Button onClick={gerarTodos} disabled={busy || !emUso.length}><Files size={15} /> Gerar termos (PDF)</Button>
      </>)}>
      {!d ? <Empty>Carregando…</Empty> : (
        <div className="eq-det">
          <div><Status s={s.status} label={s.status_label} /> <span className="small muted">{s.projeto} · {s.base}</span></div>
          {!d.itens.length && <Empty>O Administrativo ainda não anexou equipamentos a este pedido.</Empty>}
          {d.itens.some((e) => e.status === 'reservado') && <p className="small muted eq-m0">Os equipamentos reservados ficam disponíveis para anexar quando o Administrativo enviar o pedido.</p>}
          {emUso.length > 0 && !d.disponiveis.length && <p className="small muted eq-m0">Você não tem auditores vinculados em Administração › Hierarquia. Peça o cadastro ao administrador.</p>}
          {d.itens.map((e) => (
            <div key={e.id} className="eq-receb">
              <div>
                <b>{e.tipo}</b> {e.modelo} <span className="muted small">· {e.patrimonio}</span>
                {(e.headset || e.kit) && <div className="small muted">+ {[e.headset && `Headset: ${e.headset}`, e.kit && `Teclado e mouse: ${e.kit}`].filter(Boolean).join(' · ')}</div>}
              </div>
              {e.status === 'em_uso' ? (
                <select value={escolha[e.id] ?? atual(e)} onChange={(ev) => setEscolha((x) => ({ ...x, [e.id]: ev.target.value }))} aria-label={`Com quem fica ${e.patrimonio}`}>
                  {atual(e) === OUTRO && <option value={OUTRO}>{e.colaborador} (sem vínculo)</option>}
                  <option value="">Comigo</option>
                  {e.auditor_id && !d.disponiveis.some((a) => a.id === e.auditor_id) && <option value={e.auditor_id}>{e.colaborador}</option>}
                  {d.disponiveis.map((a) => <option key={a.id} value={a.id}>{[a.nome, a.funcao, a.cidade].filter(Boolean).join(' · ')}</option>)}
                </select>
              ) : <Status s={e.status} label={e.status === 'reservado' ? 'Reservado' : 'Devolução pendente'} />}
            </div>
          ))}
          {d.pessoas.length > 0 && (
            <div className="eq-bloco">
              <b>Termos</b>
              {d.pessoas.map((p) => (
                <div key={p.auditor_id || 'lider'} className="eq-anexo">
                  <span>{p.nome} <span className="muted small">· {p.qtd} equipamento(s){p.auditor_id ? '' : ' · você'}</span></span>
                  {p.termo
                    ? <a className="btn btn-outline btn-sm" href={pdfUrl(p.termo.id)} target="_blank" rel="noreferrer"><FileText size={13} /> Termo {p.termo.numero}</a>
                    : <Button variant="outline" className="btn-sm" onClick={() => gerar(p.auditor_id)} disabled={busy}><FileText size={13} /> Gerar termo</Button>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
