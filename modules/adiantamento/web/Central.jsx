// Central (RH): vê e decide todas as solicitações (1ª e 2ª em diante), paga as aprovadas e ajusta os valores padrão.
import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Empty, Field, FiltroSelect, PageHeader, useAction, usePrompt, baixarBlob } from '@hub';
import { Tabela, useFiltroSemana } from './shared.jsx';

const FILTROS = [{ value: 'em_aberto', label: 'Em aberto' }, { value: 'aprovado', label: 'Aprovado' }, { value: 'nao_aprovado', label: 'Não aprovado' }];

export default function Central({ module, api }) {
  const [lista, setLista] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [filtro, setFiltro] = useState('');
  const [erro, setErro] = useState('');
  const [run, busy] = useAction();
  const perguntar = usePrompt();
  const { filtradas, controle: controleSemana } = useFiltroSemana(lista || []);

  const carregar = useCallback(() => api.get(`/central${filtro ? `?status=${filtro}` : ''}`).then((l) => { setErro(''); setLista(l); }).catch((e) => setErro(e.message)), [api, filtro]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { api.get('/central/config').then(setCfg); }, [api]);

  const editar = (s, campos) => run(async () => {
    const atualizado = await api.patch(`/${s.id}`, campos);
    setLista((ls) => ls.map((x) => (x.id === s.id ? atualizado : x)));
  });
  const aprovar = (s) => run(() => api.post(`/${s.id}/aprovar`).then(carregar), `${s.codigo} aprovado`);
  const desconsiderar = async (s) => {
    const motivo = await perguntar({ titulo: `Desconsiderar ${s.codigo}`, label: 'Motivo (opcional)', obrigatorio: false, confirmar: 'Desconsiderar' });
    if (motivo === null) return;
    await run(() => api.post(`/${s.id}/desconsiderar`, { motivo }).then(carregar), `${s.codigo} desconsiderado`);
  };
  const pagar = (s) => run(() => api.post(`/central/${s.id}/pagar`).then(carregar), `${s.codigo} marcado como pago`);
  const despagar = (s) => run(() => api.post(`/central/${s.id}/despagar`).then(carregar), `Pagamento de ${s.codigo} desfeito`);

  async function exportar() {
    const r = await fetch(`/api/m/${module.key}/central/exportar?status=${filtro || 'aprovado'}`, { credentials: 'same-origin' });
    if (!r.ok) return;
    baixarBlob(await r.blob(), `adiantamento-${filtro || 'aprovado'}.xlsx`);
  }

  const salvarCfg = (campo) => (e) => {
    const valor = e.target.value;
    setCfg((c) => ({ ...c, [campo]: valor }));
  };
  const confirmarCfg = (campo) => () => run(() => api.put('/central/config', { [campo]: cfg[campo] }), 'Valor padrão atualizado');

  return (
    <>
      <PageHeader title={module.title} subtitle={module.labels.central}
        actions={<Button variant="outline" onClick={exportar}>Exportar Excel</Button>} />

      {cfg && (
        <Card style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Valores padrão (usados na próxima solicitação; editáveis também solicitação a solicitação)</h3>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {[['valor_diaria', 'Valor da diária'], ['lavanderia', 'Lavanderia'], ['telefonia', 'Telefonia'], ['vale_alimentacao', 'Vale Alimentação']].map(([k, label]) => (
              <Field key={k} label={label}>
                <input type="number" step="0.01" value={cfg[k]} onChange={salvarCfg(k)} onBlur={confirmarCfg(k)} style={{ width: 110 }} />
              </Field>
            ))}
          </div>
        </Card>
      )}

      <div style={{ marginBottom: 12, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ maxWidth: 220 }}><FiltroSelect label="Status" value={filtro} onChange={setFiltro} options={FILTROS} /></div>
        <div style={{ maxWidth: 220 }}>{controleSemana}</div>
      </div>

      {erro ? <Empty>Não foi possível carregar: {erro}</Empty> : !lista ? <Empty>Carregando…</Empty> : (
        <Tabela linhas={filtradas} busy={busy} podePagar
          onEditar={editar} onAprovar={aprovar} onDesconsiderar={desconsiderar} onPagar={pagar} onDespagar={despagar} />
      )}
    </>
  );
}
