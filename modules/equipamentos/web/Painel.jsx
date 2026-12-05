// Consulta do Administrativo (janela "Termos"): o que está com o líder, com cada auditor e com outras pessoas,
// e os termos. A gestão pelo próprio líder fica na aba "Meus equipamentos".
import { useEffect, useState } from 'react';
import { Files, FileText } from 'lucide-react';
import { Button, Card, Empty, fmtDateTime, useAction } from '@hub';
import { avisoPacote, baixarPacote } from './pacote.js';

const pdfUrl = (id) => `/api/m/equipamentos/termos/${id}/pdf`;

function Itens({ lista }) {
  return (
    <ul>
      {lista.map((e) => (
        <li key={e.id} className="eq-pi">
          <div>
            <b>{e.tipo}</b> {e.modelo}
            <div className="small muted">{e.patrimonio}{e.status === 'devolucao_pendente' ? ' · devolução pendente' : ''}</div>
            {e.headset && <div className="small eq-peca">+ Headset: {e.headset}</div>}
            {e.kit && <div className="small eq-peca">+ Teclado e mouse: {e.kit}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Link do termo em dia, ou botão para gerar quando ainda não existe ou os equipamentos mudaram. */
function Termo({ termo, gerar, busy, rotulo = 'Gerar termo' }) {
  return termo
    ? <a className="btn btn-outline btn-sm" href={pdfUrl(termo.id)} target="_blank" rel="noreferrer"><FileText size={13} /> Termo {termo.numero}</a>
    : <Button variant="outline" className="btn-sm" onClick={gerar} disabled={busy}><FileText size={13} /> {rotulo}</Button>;
}

export default function PainelLider({ api, liderId }) {
  const [p, setP] = useState(null);
  const [run, busy] = useAction();
  const load = () => api.get(`/central/lider/${liderId}`).then(setP);
  useEffect(() => { setP(null); load(); }, [liderId]);

  const gerar = async (corpo) => { if (await run(() => api.post('/termos', { lider_id: liderId, ...corpo }), (t) => `Termo ${t.numero} gerado para ${t.nome}`)) load(); };
  const todos = async () => { if (await run(() => baixarPacote(api, { lider_id: liderId }), avisoPacote)) load(); };

  if (!p) return <Card className="eq-painel"><Empty>Carregando…</Empty></Card>;
  const total = p.comigo.itens.length + p.outros.length + p.auditores.reduce((n, a) => n + a.itens.length, 0);
  const grupo = (chave, titulo, itens, termo, corpo) => (
    <div key={chave} className="eq-aud">
      <div className="eq-ps-top"><b>{titulo}</b>{itens.length ? <Termo termo={termo} gerar={() => gerar(corpo)} busy={busy} /> : <span className="small muted">sem equipamentos</span>}</div>
      {itens.length > 0 && <Itens lista={itens} />}
    </div>
  );

  return (
    <Card className="eq-painel">
      {total > 0 && (
        <div className="eq-ps-top">
          <h3>Estoque do líder ({total})</h3>
          <Termo termo={p.estoque} gerar={() => gerar({ estoque: true })} busy={busy} rotulo="Gerar termo do estoque inteiro" />
        </div>
      )}
      {grupo('lider', `Com ${p.lider?.nome || 'o líder'}`, p.comigo.itens, p.comigo.termo, {})}
      {p.auditores.map((a) => grupo(a.id, a.nome, a.itens, a.termo, { auditor_id: a.id }))}
      {p.pessoas.map((x) => grupo(x.nome, `${x.nome} (fora da Hierarquia)`, x.itens, x.termo, { nome: x.nome }))}
      {total > 0 && <Button className="btn-sm" onClick={todos} disabled={busy}><Files size={14} /> Um termo por pessoa (PDF)</Button>}
      {p.termos.length > 0 && (
        <details>
          <summary>Termos já gerados ({p.termos.length})</summary>
          <ul>{p.termos.map((t) => <li key={t.id} className="small"><a href={pdfUrl(t.id)} target="_blank" rel="noreferrer">{t.numero}</a> · {t.nome} · {fmtDateTime(t.created_at)}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}
