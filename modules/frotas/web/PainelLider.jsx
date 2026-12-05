// Painel do líder: veículos (deste sistema) e celulares/notebooks/monitores (sistema Equipamentos) da sua
// equipe, com o status da leitura/checklist desta semana. Juntar os dois sistemas numa tela só foi pedido
// explicitamente — veja a conversa que criou esta tela.
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, fmtDateTime, moduleApi, useAction } from '@hub';

const equipamentosApi = moduleApi('equipamentos');
const TIPO_LABEL = { veiculo: 'Veículo', celular: 'Celular', notebook: 'Notebook', monitor: 'Monitor' };
const TIPOS_EQUIP = { Celular: 'celular', Notebook: 'notebook', Monitor: 'monitor', 'Chip telefônico': 'celular' };
const FILTROS = [{ value: '', label: 'Todos' }, { value: 'veiculo', label: 'Veículos' }, { value: 'celular', label: 'Celulares' }, { value: 'notebook', label: 'Notebooks' }, { value: 'monitor', label: 'Monitores' }];

function ChecklistDialog({ api, veiculo, onClose, onDone }) {
  const [km, setKm] = useState(veiculo.km ?? '');
  const [pneusOk, setPneusOk] = useState(veiculo.pneus_ok ?? true);
  const [segurancaOk, setSegurancaOk] = useState(veiculo.seguranca_ok ?? true);
  const [observacao, setObservacao] = useState('');
  const [run, busy] = useAction();
  const enviar = async () => {
    const ok = await run(() => api.post(`/veiculos/${veiculo.id}/checklist`, { km, pneus_ok: pneusOk, seguranca_ok: segurancaOk, observacao }), 'Checklist enviado');
    if (ok) onDone();
  };
  return (
    <Modal title={`Checklist da semana · ${veiculo.placa || veiculo.modelo}`} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose}>Cancelar</Button><Button onClick={enviar} disabled={busy}>Enviar checklist</Button></>}>
      <Field label="Quilometragem atual"><input inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Os pneus estão em boas condições?" hint="Calibragem, desgaste e estepe">
        <select value={pneusOk ? '1' : '0'} onChange={(e) => setPneusOk(e.target.value === '1')}><option value="1">Sim</option><option value="0">Não</option></select>
      </Field>
      <Field label="Os itens de segurança estão ok?" hint="Cintos, triângulo, macaco, chave de roda, extintor">
        <select value={segurancaOk ? '1' : '0'} onChange={(e) => setSegurancaOk(e.target.value === '1')}><option value="1">Sim</option><option value="0">Não</option></select>
      </Field>
      <Field label="Observação (opcional)"><textarea rows={2} value={observacao} onChange={(e) => setObservacao(e.target.value)} /></Field>
    </Modal>
  );
}

export default function PainelLider({ api }) {
  const [dados, setDados] = useState(null);
  const [filtro, setFiltro] = useState('');
  const [soPendentes, setSoPendentes] = useState(false);
  const [checklist, setChecklist] = useState(null);
  const [run, busy] = useAction();

  const carregar = useCallback(() => api.get('/painel-lider').then(setDados), [api]);
  useEffect(() => { carregar(); }, [carregar]);

  const confirmarLeitura = (eq) => run(() => equipamentosApi.post('/responsaveis/leitura', { ids: [eq.id] }).then(carregar), 'Leitura confirmada');

  if (!dados) return <><PageHeader title="Painel do líder" subtitle="Veículos e equipamentos da sua equipe" back="/" /><Empty>Carregando…</Empty></>;

  const linhas = [
    ...dados.veiculos.map((v) => ({ tipo: 'veiculo', id: v.id, pessoa: v.motorista || '—', ativo: `${v.modelo || ''}${v.placa ? ` · ${v.placa}` : ''}`, lido: v.lido, quando: v.confirmado_em, ref: v })),
    ...dados.equipamentos.map((e) => ({ tipo: TIPOS_EQUIP[e.tipo] || e.tipo, id: e.id, pessoa: e.colaborador || '—', ativo: `${e.modelo || ''} · ${e.patrimonio}`, lido: e.lido, quando: e.confirmado_em, ref: e })),
  ];
  const vis = linhas.filter((l) => (!filtro || l.tipo === filtro) && (!soPendentes || !l.lido));
  const contagem = (tipo) => {
    const ls = tipo ? linhas.filter((l) => l.tipo === tipo) : linhas;
    return { total: ls.length, lidos: ls.filter((l) => l.lido).length };
  };

  return (
    <>
      <PageHeader title="Painel do líder" subtitle={`Semana de ${new Date(`${dados.semana_inicio}T12:00:00`).toLocaleDateString('pt-BR')}`} back="/" />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        {FILTROS.filter((f) => f.value).map((f) => {
          const c = contagem(f.value);
          if (!c.total) return null;
          return (
            <Card key={f.value} style={{ padding: '10px 16px', minWidth: 140 }}>
              <div className="small muted">{f.label}</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{c.lidos} <span className="small muted">de {c.total} lidos</span></div>
              {c.total - c.lidos > 0 && <div className="small" style={{ color: '#b45309' }}>{c.total - c.lidos} pendente(s)</div>}
            </Card>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <div className="fr-chips">
          {FILTROS.map((f) => <button key={f.value} className={`fr-chip ${filtro === f.value ? 'on' : ''}`} onClick={() => setFiltro(f.value)}>{f.label}</button>)}
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
          <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} /> Só pendentes
        </label>
      </div>
      <Card className="fr-card-tabela">
        {!vis.length ? <Empty>Nenhum item com esses filtros.</Empty> : (
          <div className="fr-scroll">
            <table className="table fr-table">
              <thead><tr><th>Colaborador</th><th>Ativo</th><th>Tipo</th><th>Última leitura</th><th>Status</th><th /></tr></thead>
              <tbody>
                {vis.map((l) => (
                  <tr key={`${l.tipo}-${l.id}`}>
                    <td className="cell-strong">{l.pessoa}</td>
                    <td>{l.ativo}</td>
                    <td className="small muted">{TIPO_LABEL[l.tipo] || l.tipo}</td>
                    <td className="small">{l.quando ? fmtDateTime(l.quando) : 'Nunca leu'}</td>
                    <td>{l.lido ? <Badge tone="success">Lido</Badge> : <Badge tone="warning">Pendente</Badge>}</td>
                    <td className="fr-acts">
                      {l.tipo === 'veiculo'
                        ? <Button className="btn-sm" variant="outline" onClick={() => setChecklist(l.ref)}>{l.lido ? 'Refazer checklist' : 'Fazer checklist'}</Button>
                        : !l.lido && <Button className="btn-sm" variant="outline" disabled={busy} onClick={() => confirmarLeitura(l.ref)}><CheckCircle2 size={14} /> Confirmar leitura</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {checklist && <ChecklistDialog api={api} veiculo={checklist} onClose={() => setChecklist(null)} onDone={() => { setChecklist(null); carregar(); }} />}
    </>
  );
}
