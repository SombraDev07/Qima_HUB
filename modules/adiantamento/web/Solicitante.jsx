// Solicitante (líder): cria a 2ª solicitação em diante (escolhe pessoa e auditor; o período é calculado
// sozinho, encadeado a partir da última solicitação da pessoa) e decide as que criou.
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Empty, Field, Modal, PageHeader, fmtDate, useAction, usePrompt } from '@hub';
import { Tabela, useFiltroSemana } from './shared.jsx';

function NovaDialog({ api, pessoas, auditores, onClose, onDone }) {
  const [bancoId, setBancoId] = useState('');
  const [auditorId, setAuditorId] = useState('');
  const [periodo, setPeriodo] = useState(null);
  const [erro, setErro] = useState('');
  const [run, busy] = useAction();

  useEffect(() => {
    setPeriodo(null);
    if (!bancoId) return;
    api.get(`/proximo/${bancoId}`).then(setPeriodo).catch((e) => setErro(e.message));
  }, [api, bancoId]);

  async function criar() {
    setErro('');
    if (!bancoId || !auditorId) return setErro('Escolha a pessoa e o auditor.');
    const ok = await run(() => api.post('/meus', { banco_id: Number(bancoId), auditor_id: Number(auditorId) }), 'Solicitação criada');
    if (ok) onDone();
  }

  return (
    <Modal title="Nova solicitação (2ª em diante)" onClose={onClose}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button onClick={criar} disabled={busy || !periodo}>Criar</Button>
      </>}>
      {erro && <div className="alert alert-error">{erro}</div>}
      <Field label="Pessoa">
        <select value={bancoId} onChange={(e) => setBancoId(e.target.value)}>
          <option value="">Selecione…</option>
          {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
      </Field>
      <Field label="Auditor">
        <select value={auditorId} onChange={(e) => setAuditorId(e.target.value)}>
          <option value="">Selecione…</option>
          {auditores.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
        </select>
      </Field>
      {bancoId && (
        <Field label="Período" hint="Calculado sozinho: a próxima semana (Domingo a Sábado) depois da última solicitação dela.">
          <p className="cell-strong">{periodo ? `${fmtDate(periodo.inicio)} a ${fmtDate(periodo.fim)}` : 'Calculando…'}</p>
        </Field>
      )}
    </Modal>
  );
}

export default function Solicitante({ module, api }) {
  const [lista, setLista] = useState(null);
  const [pessoas, setPessoas] = useState([]);
  const [auditores, setAuditores] = useState([]);
  const [erro, setErro] = useState('');
  const [abrir, setAbrir] = useState(false);
  const [run, busy] = useAction();
  const perguntar = usePrompt();
  const { filtradas, controle: controleSemana } = useFiltroSemana(lista || []);

  const carregar = useCallback(() => api.get('/meus').then((l) => { setErro(''); setLista(l); }).catch((e) => setErro(e.message)), [api]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { api.get('/pessoas').then(setPessoas); api.get('/auditores').then(setAuditores); }, [api]);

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

  return (
    <>
      <PageHeader title={module.title} subtitle={module.labels.solicitante}
        actions={<Button onClick={() => setAbrir(true)}><Plus size={15} /> Nova solicitação</Button>} />

      {abrir && <NovaDialog api={api} pessoas={pessoas} auditores={auditores} onClose={() => setAbrir(false)} onDone={() => { setAbrir(false); carregar(); }} />}

      {lista && <div style={{ marginBottom: 12, maxWidth: 220 }}>{controleSemana}</div>}

      {erro ? <Empty>Não foi possível carregar: {erro}</Empty> : !lista ? <Empty>Carregando…</Empty> : (
        <Tabela linhas={filtradas} busy={busy} podePagar={false}
          onEditar={editar} onAprovar={aprovar} onDesconsiderar={desconsiderar} onPagar={() => {}} onDespagar={() => {}} />
      )}
    </>
  );
}
