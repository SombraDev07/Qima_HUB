// Peças usadas pelas duas telas (Central e Solicitante) do Adiantamento.
import { useMemo, useState } from 'react';
import { Badge, Button, FiltroSelect, addDays, fmtDate, money } from '@hub';

export const STATUS_TONE = { em_aberto: 'warning', aprovado: 'success', nao_aprovado: 'danger' };
export const STATUS_LABEL = { em_aberto: 'Em aberto', aprovado: 'Aprovado', nao_aprovado: 'Não aprovado' };

export function Status({ s }) {
  return <Badge tone={STATUS_TONE[s] || 'neutral'}>{STATUS_LABEL[s] || s}</Badge>;
}

/** Filtro por semana (cada semana é o "início" das solicitações daquela lista): devolve o controle (JSX,
 * pronto para colocar na tela) e a lista já filtrada por ele. */
export function useFiltroSemana(linhas) {
  const [semana, setSemana] = useState('');
  const semanas = useMemo(() => [...new Set(linhas.map((s) => s.inicio))].sort().reverse(), [linhas]);
  const filtradas = useMemo(() => (semana ? linhas.filter((s) => s.inicio === semana) : linhas), [linhas, semana]);
  const controle = (
    <FiltroSelect label="Semana" value={semana} onChange={setSemana}
      options={semanas.map((s) => ({ value: s, label: `${fmtDate(s)} a ${fmtDate(addDays(s, 6))}` }))} />
  );
  return { filtradas, controle };
}

/** Tabela com os valores editáveis na própria linha (cabeçalho escuro, padrão das listas do HUB). */
export function Tabela({ linhas, onEditar, onAprovar, onDesconsiderar, onPagar, onDespagar, podePagar, busy }) {
  if (!linhas.length) return <p className="muted" style={{ padding: 16 }}>Nenhuma solicitação por aqui.</p>;
  const campo = (s, k) => (
    <input type="number" step="0.01" defaultValue={s[k]} disabled={s.status !== 'em_aberto' || busy}
      onBlur={(e) => { if (e.target.value !== String(s[k])) onEditar(s, { [k]: e.target.value }); }} />
  );
  const soma = (k) => linhas.reduce((acc, s) => acc + Number(s[k] || 0), 0);
  return (
    <div className="card ad-card-tabela">
      <div className="ad-scroll">
        <table className="table ad-table">
          <thead>
            <tr>
              <th>Código</th><th>Origem</th><th>Pessoa</th><th>Auditor</th><th>Período</th><th>Diárias</th>
              <th>Auxílio diário</th><th>Lavanderia</th><th>Telefonia</th><th>Vale Alimentação</th>
              <th>Total</th><th>Status</th><th>Pagamento</th><th />
            </tr>
          </thead>
          <tbody>
            {linhas.map((s) => (
              <tr key={s.id}>
                <td className="cell-strong">{s.codigo}</td>
                <td className="small muted">{s.origem === 'rh' ? '1ª · RH' : `2ª+ · ${s.criado_por_nome || 'líder'}`}</td>
                <td>{s.nome}</td>
                <td className="small muted">{s.auditor_nome || '—'}</td>
                <td className="small">{fmtDate(s.inicio)} a {fmtDate(s.fim)}</td>
                <td className="small">{s.dias}</td>
                <td>{campo(s, 'auxilio_diario')}</td>
                <td>{campo(s, 'lavanderia')}</td>
                <td>{campo(s, 'telefonia')}</td>
                <td>{campo(s, 'vale_alimentacao')}</td>
                <td><b>{money(s.total)}</b></td>
                <td><Status s={s.status} /></td>
                <td>{s.pago_em ? <Badge tone="success">Pago</Badge> : s.status === 'aprovado' ? <Badge tone="neutral">A pagar</Badge> : '—'}</td>
                <td className="ad-acoes-lin">
                  {s.status === 'em_aberto' && <>
                    <Button variant="danger" className="btn-sm" disabled={busy} onClick={() => onDesconsiderar(s)}>Desconsiderar</Button>
                    <Button className="btn-sm" disabled={busy} onClick={() => onAprovar(s)}>Aprovar</Button>
                  </>}
                  {podePagar && s.status === 'aprovado' && (s.pago_em
                    ? <Button variant="outline" className="btn-sm" disabled={busy} onClick={() => onDespagar(s)}>Desfazer pagamento</Button>
                    : <Button className="btn-sm" disabled={busy} onClick={() => onPagar(s)}>Marcar pago</Button>)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6} className="cell-strong">Total ({linhas.length})</td>
              <td><b>{money(soma('auxilio_diario'))}</b></td>
              <td><b>{money(soma('lavanderia'))}</b></td>
              <td><b>{money(soma('telefonia'))}</b></td>
              <td><b>{money(soma('vale_alimentacao'))}</b></td>
              <td><b>{money(soma('total'))}</b></td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>
      {linhas.some((s) => s.motivo_recusa) && (
        <div className="ad-motivos">
          {linhas.filter((s) => s.motivo_recusa).map((s) => <p key={s.id} className="muted small">{s.codigo}: {s.motivo_recusa}</p>)}
        </div>
      )}
    </div>
  );
}
