// Componentes compartilhados das telas do Viagem.
import { useState } from 'react';
import { Bus, Plane, FileText, Download, Trash2 } from 'lucide-react';
import { Badge, Card, fmtDate, fmtDateTime, fmtCpf, money } from '@hub';

export const STATUS = {
  pendente: { label: 'Aguardando central', tone: 'warning' },
  agendando: { label: 'Em agendamento', tone: 'info' },
  agendado: { label: 'Agendado', tone: 'success' },
  recusado: { label: 'Recusado', tone: 'brand' },
  cancelado: { label: 'Cancelado', tone: 'muted' },
};
export const TRANSPORTE = { onibus: 'Ônibus', aviao: 'Avião' };
/** Status de cada passagem (uma por passageiro), controlado pela central. */
export const STATUS_PASSAGEM = {
  cotacao: { label: 'Em cotação', tone: 'warning' },
  comprado: { label: 'Comprado', tone: 'info' },
  embarcado: { label: 'Embarcado', tone: 'success' },
  noshow: { label: 'Perdido / no-show', tone: 'brand' },
  cancelado: { label: 'Cancelado', tone: 'muted' },
};
/** O que a central pode escolher em cada fase do pedido (igual ao servidor). */
export const PASSAGEM_POR_PEDIDO = { agendando: ['cotacao', 'comprado', 'cancelado'], agendado: ['comprado', 'embarcado', 'noshow', 'cancelado'] };
export const TIPO_ANEXO = { bilhete: 'Bilhete', pagamento: 'Comprovante de pagamento', cancelamento: 'Cancelamento' };
export const StatusPassagem = ({ s }) => (s ? <Badge tone={STATUS_PASSAGEM[s]?.tone}>{STATUS_PASSAGEM[s]?.label || s}</Badge> : <span className="muted">—</span>);
export const StatusBadge = ({ s }) => <Badge tone={STATUS[s]?.tone}>{STATUS[s]?.label || s}</Badge>;
export const IconeTransporte = ({ t, size = 15 }) => (t === 'aviao' ? <Plane size={size} /> : <Bus size={size} />);
export const trecho = (p) => `${p.origem}/${p.origem_uf} → ${p.destino}/${p.destino_uf}`;
export const fmtTel = (v) => {
  if (/[•*]/.test(String(v || ''))) return v; // já vem mascarado do servidor
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
};
export const anexoUrl = (key, a, download) => `/api/m/${key}/anexos/${a.id}${download ? '?download=1' : ''}`;

/** Resumo da viagem (trecho, transporte, datas). */
export function ResumoViagem({ p }) {
  return (
    <Card className="vg-resumo">
      <div><span className="muted small">Trecho</span><b>{trecho(p)}</b></div>
      <div><span className="muted small">Transporte</span><b className="vg-ico"><IconeTransporte t={p.transporte} /> {TRANSPORTE[p.transporte]}</b></div>
      <div><span className="muted small">Saída</span><b>{fmtDate(p.data_ida)} às {p.horario}</b></div>
      <div><span className="muted small">Volta</span><b>{p.data_volta ? fmtDate(p.data_volta) : 'Só ida'}</b></div>
      <div><span className="muted small">Solicitante</span><b>{p.solicitante_nome}</b></div>
      <div><span className="muted small">Enviado em</span><b>{fmtDateTime(p.created_at)}</b></div>
      {p.obs && <div className="vg-resumo-obs"><span className="muted small">Observações</span><span>{p.obs}</span></div>}
    </Card>
  );
}

/** Tabela dos passageiros. mostrarStatus = status de cada passagem; mostrarPassagem = localizador e valor pago. */
export function TabelaPassageiros({ passageiros, mostrarPassagem, mostrarStatus }) {
  return (
    <Card className="table-card">
      <table className="table vg-table">
        <thead>
          <tr>
            <th>Passageiro</th><th>CPF</th><th>RG</th><th>Nascimento</th><th>Contato</th><th>BU</th><th>Poltrona</th>
            {mostrarStatus && <th>Passagem</th>}
            {mostrarPassagem && <><th>Localizador</th><th>Valor</th></>}
          </tr>
        </thead>
        <tbody>
          {passageiros.map((x) => (
            <tr key={x.id}>
              <td className="cell-strong">{x.nome}</td>
              <td className="vg-nowrap">{/^\d{11}$/.test(x.cpf || '') ? fmtCpf(x.cpf) : (x.cpf || '—')}</td>
              <td>{x.rg || '—'}</td>
              <td>{!x.nascimento ? '—' : x.nascimento.includes('*') ? x.nascimento : fmtDate(x.nascimento)}</td>
              <td>{x.email}<div className="muted small">{fmtTel(x.telefone)}</div></td>
              <td>{x.bu}</td>
              <td>{x.poltrona || <span className="muted">—</span>}</td>
              {mostrarStatus && <td><StatusPassagem s={x.status_passagem} /></td>}
              {mostrarPassagem && (
                <>
                  <td>{x.localizador || <span className="muted">—</span>}</td>
                  <td>{x.valor != null ? money(x.valor) : <span className="muted">—</span>}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Lista de anexos (abrir, baixar e, para a central, remover). comTipo = mostra se é bilhete, comprovante ou cancelamento. */
export function Passagens({ module, anexos, onRemover, podeRemover = () => true, busy, comTipo, vazio = 'Nenhuma passagem anexada ainda.' }) {
  if (!anexos.length) return vazio ? <p className="muted small vg-m0">{vazio}</p> : null;
  return (
    <ul className="vg-anexos">
      {anexos.map((a) => (
        <li key={a.id}>
          <FileText size={16} />
          {comTipo && <span className={`vg-tipo vg-tipo-${a.tipo}`}>{TIPO_ANEXO[a.tipo] || 'Anexo'}</span>}
          <a href={anexoUrl(module.key, a)} target="_blank" rel="noreferrer">{a.nome}</a>
          <span className="muted small">{Math.max(1, Math.round(a.tamanho / 1024))} KB</span>
          <a className="vg-icon-btn" href={anexoUrl(module.key, a, true)} title="Baixar"><Download size={15} /></a>
          {onRemover && podeRemover(a) && <button type="button" className="vg-icon-btn" onClick={() => onRemover(a)} disabled={busy} title="Remover"><Trash2 size={15} /></button>}
        </li>
      ))}
    </ul>
  );
}

export function Historico({ itens = [] }) {
  const [open, setOpen] = useState(false);
  if (!itens.length) return null;
  return (
    <>
      <h3 className="vg-section"><button type="button" className="vg-link" onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Histórico ({itens.length})</button></h3>
      {open && (
        <Card>
          {itens.map((h) => (
            <div key={h.id} className="vg-hist">
              <span className="muted small">{fmtDateTime(h.created_at)}</span> <b>{h.acao}</b>{h.detalhe ? ` · ${h.detalhe}` : ''} <span className="muted small">— {h.user_nome}</span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
