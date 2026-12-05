// O líder abre o próprio pedido: vê o que o Administrativo anexou e todos os responsáveis dele, anexa o pedido
// inteiro (ou cada equipamento) a um deles e gera os termos.
import { useEffect, useState } from 'react';
import { FileText, Files, Save, UserRoundPlus } from 'lucide-react';
import { Button, Empty, Modal, useAction } from '@hub';
import { Status } from './shared.jsx';
import { avisoPacote, baixarPacote } from './pacote.js';

const pdfUrl = (id) => `/api/m/equipamentos/termos/${id}/pdf`;
const TIPO = { lider: 'você', auditor: 'auditor(a)', pessoa: 'fora da Hierarquia' };

export default function PedidoEquipamentos({ api, id, onClose, onMudou }) {
  const [d, setD] = useState(null);
  const [escolha, setEscolha] = useState({}); // equipamento → chave do responsável
  const [run, busy] = useAction();
  const load = () => api.get(`/solicitacoes/${id}/equipamentos`).then((r) => { setD(r); setEscolha({}); });
  useEffect(() => { load(); }, [id]);

  const s = d?.solicitacao;
  const pessoas = d?.responsaveis || [];
  const demais = d?.sem_equipamento || []; // podem receber, mas ainda não têm equipamento (lista do administrador)
  const escolhas = [...pessoas, ...demais];
  const emUso = d?.itens.filter((e) => e.status === 'em_uso') || [];
  const destino = (equipamento, chave) => {
    const p = escolhas.find((x) => x.chave === chave);
    return { id: equipamento, auditor_id: p?.auditor_id || null, nome: p?.tipo === 'pessoa' ? p.nome : null };
  };
  const mudancas = emUso.filter((e) => e.id in escolha && escolha[e.id] !== e.com).map((e) => destino(e.id, escolha[e.id]));
  const depois = () => { load(); onMudou(); };
  const anexar = (destinos) => api.post(`/solicitacoes/${id}/auditores`, { destinos });
  const aviso = (r) => (r.termos.length ? `Anexado. Termo(s): ${r.termos.map((t) => `${t.numero} ${t.nome}`).join(', ')}` : 'Equipamentos atualizados');

  const salvar = async () => { if (await run(() => anexar(mudancas), aviso)) depois(); };
  // o pedido inteiro para uma pessoa só
  const anexarTudo = async (p) => { if (await run(() => anexar(emUso.filter((e) => e.com !== p.chave).map((e) => destino(e.id, p.chave))), aviso)) depois(); };
  const gerarTodos = async () => {
    await run(async () => { if (mudancas.length) await anexar(mudancas); return baixarPacote(api, { solicitacao_id: id }); }, avisoPacote);
    depois();
  };
  const gerar = async (p) => {
    const corpo = { auditor_id: p.auditor_id || null, nome: p.tipo === 'pessoa' ? p.nome : null };
    if (await run(() => api.post('/termos', corpo), (t) => `Termo ${t.numero} gerado para ${t.nome}`)) load();
  };

  return (
    <Modal title={s ? `${s.codigo} · equipamentos recebidos` : 'Carregando…'} onClose={onClose} wide
      footer={d && (<>
        <Button variant="outline" onClick={onClose}>Fechar</Button>
        <Button variant="outline" onClick={salvar} disabled={busy || !mudancas.length}><Save size={15} /> Salvar anexos</Button>
        <Button onClick={gerarTodos} disabled={busy || !emUso.length}><Files size={15} /> Gerar termos deste pedido (PDF)</Button>
      </>)}>
      {!d ? <Empty>Carregando…</Empty> : (
        <div className="eq-det">
          <div><Status s={s.status} label={s.status_label} /> <span className="small muted">{s.projeto} · {s.base}</span></div>
          {!d.itens.length && <Empty>O Administrativo ainda não anexou equipamentos a este pedido.</Empty>}
          {d.itens.some((e) => e.status === 'reservado') && <p className="small muted eq-m0">Os equipamentos reservados ficam disponíveis para anexar quando o Administrativo enviar o pedido.</p>}
          {d.itens.map((e) => (
            <div key={e.id} className="eq-receb">
              <div>
                <b>{e.tipo}</b> {e.modelo} <span className="muted small">· {e.patrimonio}</span>
                {(e.headset || e.kit) && <div className="small muted">+ {[e.headset && `Headset: ${e.headset}`, e.kit && `Teclado e mouse: ${e.kit}`].filter(Boolean).join(' · ')}</div>}
              </div>
              {e.status === 'em_uso' ? (
                <select value={escolha[e.id] ?? e.com} onChange={(ev) => setEscolha((x) => ({ ...x, [e.id]: ev.target.value }))} aria-label={`Com quem fica ${e.patrimonio}`}>
                  {escolhas.map((p) => <option key={p.chave} value={p.chave}>{p.tipo === 'lider' ? 'Comigo' : [p.nome, p.detalhe].filter(Boolean).join(' · ')}</option>)}
                </select>
              ) : <Status s={e.status} label={e.status === 'reservado' ? 'Reservado' : 'Devolução pendente'} />}
            </div>
          ))}

          <div className="eq-bloco">
            <b>Meus responsáveis</b>
            {demais.length > 0 && emUso.length > 0 && (
              <select value="" disabled={busy} onChange={(ev) => { const p = demais.find((x) => x.chave === ev.target.value); if (p) anexarTudo(p); }} aria-label="Anexar o pedido inteiro a outra pessoa">
                <option value="">Anexar o pedido inteiro a outra pessoa…</option>
                {demais.map((p) => <option key={p.chave} value={p.chave}>{[p.nome, p.detalhe].filter(Boolean).join(' · ')}</option>)}
              </select>
            )}
            {!d.tem_auditores && <p className="small muted eq-m0">Você ainda não tem auditores em Administração › Hierarquia. Peça o cadastro ao administrador.</p>}
            {pessoas.map((p) => {
              const falta = emUso.some((e) => e.com !== p.chave);
              return (
                <div key={p.chave} className="eq-anexo eq-resp">
                  <span><b>{p.nome}</b> <span className="muted small">· {TIPO[p.tipo]} · {p.qtd} equipamento(s)</span></span>
                  <span className="eq-resp-acoes">
                    {emUso.length > 0 && (falta
                      ? <Button variant="outline" className="btn-sm" onClick={() => anexarTudo(p)} disabled={busy}><UserRoundPlus size={13} /> Anexar pedido</Button>
                      : <span className="eq-st eq-st-verde">Com este pedido</span>)}
                    {p.qtd > 0 && (p.termo
                      ? <a className="btn btn-outline btn-sm" href={pdfUrl(p.termo.id)} target="_blank" rel="noreferrer"><FileText size={13} /> Termo {p.termo.numero}</a>
                      : <Button variant="outline" className="btn-sm" onClick={() => gerar(p)} disabled={busy}><FileText size={13} /> Gerar termo</Button>)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
