// Administração › Hierarquia: Regional (fixo: BCERO/BPRSC/BRSSO) > Distrito (a cidade) e, vinculada ao
// Distrito, a cadeia Supervisor > Líder > Auditor — usada para restringir, quando um Líder escolhe uma pessoa
// em outro sistema (Adiantamento, Viagem, "motorista" em Frotas, "colaborador" em Equipamentos), a lista aos
// auditores vinculados a ele. Ver core/server/adminHierarquia.js (API) e moduleLoader.js (ctx.auditoresDoLider).
import { useEffect, useState } from 'react';
import { Plus, Trash2, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { api } from '../../shared/api.js';
import { Alert, Badge, Button, Card, Field } from '../../shared/ui.jsx';
import { useConfirm } from '../../shared/dialogo.jsx';

/** Campo com botão "+" para acrescentar um nome simples (distrito, regional, cidade). */
function NovoNome({ placeholder, onAdd, small }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const nome = v.trim();
    if (!nome) return;
    setBusy(true);
    try { await onAdd(nome); setV(''); } finally { setBusy(false); }
  };
  return (
    <div className={small ? 'hq-add hq-add-sm' : 'hq-add'}>
      <input value={v} placeholder={placeholder} maxLength={80} onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()} />
      <Button variant="outline" className="btn-sm" disabled={busy || !v.trim()} onClick={add}><Plus size={14} /></Button>
    </div>
  );
}

/** Seletor de conta (supervisor/líder): só contas ativas. */
function SeletorUser({ users, value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Escolha uma conta…</option>
      {users.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.email}</option>)}
    </select>
  );
}

/** Busca de pessoa no banco da Contratação (para vincular como auditor de um líder). Ao clicar no campo já
 * mostra uma lista pronta (sem precisar digitar nada); a partir daí, vai filtrando conforme digita. */
function BuscaAuditor({ onAdd }) {
  const [q, setQ] = useState('');
  const [opcoes, setOpcoes] = useState([]);
  const [foco, setFoco] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!foco) return;
    const termo = q.trim();
    const t = setTimeout(() => {
      api(`/api/admin/hierarquia/banco-pessoas?q=${encodeURIComponent(termo)}`).then(setOpcoes).catch(() => setOpcoes([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, foco]);

  const escolher = async (p) => {
    setBusy(true);
    try { await onAdd(p); setQ(''); setOpcoes([]); } finally { setBusy(false); }
  };

  return (
    <div className="hq-busca">
      <div className="hq-add hq-add-sm">
        <Search size={14} className="muted" />
        <input value={q} placeholder="Buscar pessoa pelo nome…" onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFoco(true)} onBlur={() => setTimeout(() => setFoco(false), 150)} disabled={busy} />
      </div>
      {foco && opcoes.length > 0 && (
        <div className="hq-opcoes">
          {opcoes.map((p) => (
            <button type="button" key={p.id} className="hq-opcao" disabled={busy} onClick={() => escolher(p)}>
              {p.nome}{p.funcao ? ` · ${p.funcao}` : ''}{p.demitido ? ' · demitido(a)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AuditorRow({ auditor, onRemover }) {
  const confirmar = useConfirm();
  const remover = async () => {
    if (await confirmar({ titulo: `Desvincular ${auditor.nome}?`, confirmar: 'Desvincular' })) onRemover();
  };
  return (
    <div className="hq-linha hq-linha-fina">
      <span>{auditor.nome}</span>
      <button type="button" className="icon-btn" aria-label="Desvincular" onClick={remover}><Trash2 size={14} /></button>
    </div>
  );
}

function LiderBlock({ lider, auditores, acao }) {
  const [aberto, setAberto] = useState(false);
  const confirmar = useConfirm();
  const removerLider = async () => {
    if (await confirmar({ titulo: `Desvincular líder ${lider.nome}?`, mensagem: 'Os auditores vinculados a ele também perdem o vínculo.', confirmar: 'Desvincular', perigo: true })) {
      acao(() => api(`/api/admin/hierarquia/lideres/${lider.id}`, { method: 'DELETE' }));
    }
  };
  return (
    <div className="hq-bloco">
      <div className="hq-linha">
        <button type="button" className="hq-toggle" onClick={() => setAberto((a) => !a)}>
          {aberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {lider.nome}
        </button>
        <Badge tone="neutral">{auditores.length} auditor(es)</Badge>
        <button type="button" className="icon-btn" aria-label="Desvincular líder" onClick={removerLider}><Trash2 size={14} /></button>
      </div>
      {aberto && (
        <div className="hq-sub">
          {auditores.map((a) => (
            <AuditorRow key={a.id} auditor={a} onRemover={() => acao(() => api(`/api/admin/hierarquia/auditores/${a.id}`, { method: 'DELETE' }))} />
          ))}
          {!auditores.length && <p className="muted small">Nenhum auditor vinculado ainda.</p>}
          <BuscaAuditor onAdd={(p) => acao(() => api('/api/admin/hierarquia/auditores', { method: 'POST', body: { lider_id: lider.id, banco_id: p.id } }))} />
        </div>
      )}
    </div>
  );
}

function SupervisorBlock({ supervisor, lideres, auditoresPorLider, users, supervisorUserIds, acao }) {
  const [aberto, setAberto] = useState(true);
  const [novoLider, setNovoLider] = useState('');
  const confirmar = useConfirm();
  // só não entram de novo: quem já é líder sob ESTE supervisor, e quem é supervisor em algum distrito
  // (a mesma pessoa pode, sim, ser líder sob mais de um supervisor/distrito diferente).
  const lideresAqui = new Set(lideres.map((l) => l.user_id));
  const usersDisponiveis = users.filter((u) => !supervisorUserIds.has(u.id) && !lideresAqui.has(u.id));
  const removerSupervisor = async () => {
    if (await confirmar({ titulo: `Desvincular supervisor(a) ${supervisor.nome}?`, mensagem: 'Os líderes e auditores sob ele(a) também perdem o vínculo.', confirmar: 'Desvincular', perigo: true })) {
      acao(() => api(`/api/admin/hierarquia/supervisores/${supervisor.id}`, { method: 'DELETE' }));
    }
  };
  const addLider = async () => {
    if (!novoLider) return;
    await acao(() => api('/api/admin/hierarquia/lideres', { method: 'POST', body: { supervisor_id: supervisor.id, user_id: Number(novoLider) } }));
    setNovoLider('');
  };
  return (
    <Card className="hq-card">
      <div className="hq-linha">
        <button type="button" className="hq-toggle" onClick={() => setAberto((a) => !a)}>
          {aberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />} <b>{supervisor.nome}</b> <span className="muted small">{supervisor.email}</span>
        </button>
        <Badge tone="neutral">{lideres.length} líder(es)</Badge>
        <button type="button" className="icon-btn" aria-label="Desvincular supervisor" onClick={removerSupervisor}><Trash2 size={14} /></button>
      </div>
      {aberto && (
        <div className="hq-sub">
          {lideres.map((l) => (
            <LiderBlock key={l.id} lider={l} auditores={auditoresPorLider.get(l.id) || []} acao={acao} />
          ))}
          {!lideres.length && <p className="muted small">Nenhum líder vinculado ainda.</p>}
          <div className="hq-add">
            <SeletorUser users={usersDisponiveis} value={novoLider} onChange={setNovoLider} />
            <Button variant="outline" className="btn-sm" disabled={!novoLider} onClick={addLider}><Plus size={14} /> Líder</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Rascunho de um líder dentro do formulário "anexar supervisor com equipe": ainda não existe no banco,
 * só vira líder (e seus auditores) quando o conjunto todo é salvo. */
function LiderRascunho({ lider, usersDisponiveis, onUser, onRemover, onAddAuditor, onRemoverAuditor }) {
  return (
    <div className="hq-bloco">
      <div className="hq-linha hq-linha-fina">
        <SeletorUser users={usersDisponiveis} value={lider.userId} onChange={onUser} />
        <button type="button" className="icon-btn" aria-label="Remover líder do rascunho" onClick={onRemover}><Trash2 size={14} /></button>
      </div>
      <div className="hq-cidades">
        {lider.auditores.map((a) => (
          <span key={a.id} className="hq-chip">{a.nome} <button type="button" onClick={() => onRemoverAuditor(a.id)} aria-label={`Remover ${a.nome}`}>×</button></span>
        ))}
      </div>
      <BuscaAuditor onAdd={onAddAuditor} />
    </div>
  );
}

/** Formulário único para anexar um supervisor novo já com a tropa dele: líder(es) e, para cada líder, seus
 * auditores — tudo num só "Salvar", em vez de criar o supervisor e depois abrir cada líder para completar. */
function NovoSupervisorComEquipe({ distritoId, users, usersDisponiveisSupervisor, supervisorUserIds, acao }) {
  const [aberto, setAberto] = useState(false);
  const [supervisorUserId, setSupervisorUserId] = useState('');
  const [lideres, setLideres] = useState([]);
  const [busy, setBusy] = useState(false);

  const addLiderRascunho = () => setLideres((ls) => [...ls, { key: `${Date.now()}-${ls.length}`, userId: '', auditores: [] }]);
  const removerLiderRascunho = (key) => setLideres((ls) => ls.filter((l) => l.key !== key));
  const setLiderUser = (key, userId) => setLideres((ls) => ls.map((l) => (l.key === key ? { ...l, userId } : l)));
  const addAuditor = (key, p) => setLideres((ls) => ls.map((l) => (l.key === key && !l.auditores.some((a) => a.id === p.id) ? { ...l, auditores: [...l.auditores, p] } : l)));
  const removerAuditor = (key, bancoId) => setLideres((ls) => ls.map((l) => (l.key === key ? { ...l, auditores: l.auditores.filter((a) => a.id !== bancoId) } : l)));

  // candidatos a líder: não pode ser quem já é supervisor em algum distrito, nem o próprio supervisor
  // escolhido aqui, nem alguém já escolhido como líder em OUTRA linha deste mesmo rascunho (nunca a própria
  // linha — senão a pessoa some da sua própria lista assim que é escolhida, e a seleção "trava").
  const usersDisponiveisLiderPara = (key) => {
    const escolhidosEmOutras = new Set(lideres.filter((l) => l.key !== key).map((l) => Number(l.userId)).filter(Boolean));
    return users.filter((u) => !supervisorUserIds.has(u.id) && u.id !== Number(supervisorUserId) && !escolhidosEmOutras.has(u.id));
  };

  const limpar = () => { setSupervisorUserId(''); setLideres([]); setAberto(false); };

  const salvar = async () => {
    if (!supervisorUserId) return;
    setBusy(true);
    await acao(async () => {
      const sup = await api('/api/admin/hierarquia/supervisores', { method: 'POST', body: { distrito_id: distritoId, user_id: Number(supervisorUserId) } });
      for (const l of lideres) {
        if (!l.userId) continue;
        const lid = await api('/api/admin/hierarquia/lideres', { method: 'POST', body: { supervisor_id: sup.id, user_id: Number(l.userId) } });
        for (const a of l.auditores) {
          await api('/api/admin/hierarquia/auditores', { method: 'POST', body: { lider_id: lid.id, banco_id: a.id } });
        }
      }
    });
    setBusy(false);
    limpar();
  };

  if (!aberto) {
    return <Button variant="outline" className="btn-sm" onClick={() => setAberto(true)}><Plus size={14} /> Anexar supervisor</Button>;
  }

  return (
    <div className="hq-bloco">
      <div className="hq-secao-titulo">Novo supervisor</div>
      <SeletorUser users={usersDisponiveisSupervisor} value={supervisorUserId} onChange={setSupervisorUserId} />

      <div className="hq-secao-titulo hq-add-sm">Líderes dele(a) (opcional, com os auditores de cada um)</div>
      {lideres.map((l) => (
        <LiderRascunho key={l.key} lider={l} usersDisponiveis={usersDisponiveisLiderPara(l.key)}
          onUser={(v) => setLiderUser(l.key, v)} onRemover={() => removerLiderRascunho(l.key)}
          onAddAuditor={(p) => addAuditor(l.key, p)} onRemoverAuditor={(id) => removerAuditor(l.key, id)} />
      ))}
      <Button variant="outline" className="btn-sm hq-add-sm" onClick={addLiderRascunho}><Plus size={14} /> Líder</Button>

      <div className="hq-add">
        <Button onClick={salvar} disabled={busy || !supervisorUserId}>Salvar supervisor e equipe</Button>
        <Button variant="outline" onClick={limpar} disabled={busy}>Cancelar</Button>
      </div>
    </div>
  );
}

function DistritoRow({ distrito, supervisores, lideresPorSupervisor, auditoresPorLider, users, supervisorUserIds, liderUserIds, acao }) {
  const confirmar = useConfirm();
  // só não entram de novo: quem já é supervisor NESTE distrito, e quem é líder em algum lugar (a mesma
  // pessoa pode, sim, ser supervisor(a) em mais de um distrito diferente).
  const supervisoresAqui = new Set(supervisores.map((s) => s.user_id));
  const usersDisponiveis = users.filter((u) => !liderUserIds.has(u.id) && !supervisoresAqui.has(u.id));

  const removerDistrito = async () => {
    if (await confirmar({ titulo: `Excluir o distrito ${distrito.nome}?`, mensagem: 'Supervisores, líderes e auditores vinculados a ele também são excluídos.', confirmar: 'Excluir', perigo: true })) {
      acao(() => api(`/api/admin/hierarquia/distritos/${distrito.id}`, { method: 'DELETE' }));
    }
  };

  return (
    <div className="hq-regional">
      <div className="hq-linha hq-linha-fina">
        <b>{distrito.nome}</b>
        <button type="button" className="icon-btn" aria-label="Excluir distrito" onClick={removerDistrito}><Trash2 size={14} /></button>
      </div>
      <div className="hq-sub">
        {supervisores.map((s) => (
          <SupervisorBlock key={s.id} supervisor={s} lideres={lideresPorSupervisor.get(s.id) || []}
            auditoresPorLider={auditoresPorLider} users={users} supervisorUserIds={supervisorUserIds} acao={acao} />
        ))}
        {!supervisores.length && <p className="muted small">Nenhum supervisor vinculado ainda.</p>}
        <NovoSupervisorComEquipe distritoId={distrito.id} users={users} usersDisponiveisSupervisor={usersDisponiveis}
          supervisorUserIds={supervisorUserIds} acao={acao} />
      </div>
    </div>
  );
}

function RegionalCard({ regional, supervisoresPorDistrito, lideresPorSupervisor, auditoresPorLider, users, supervisorUserIds, liderUserIds, acao }) {
  const confirmar = useConfirm();
  const removerRegional = async () => {
    if (await confirmar({ titulo: `Excluir a regional ${regional.nome}?`, mensagem: 'Distritos, supervisores, líderes e auditores vinculados a ela também são excluídos.', confirmar: 'Excluir', perigo: true })) {
      acao(() => api(`/api/admin/hierarquia/regionais/${regional.id}`, { method: 'DELETE' }));
    }
  };
  const addDistrito = (nome) => acao(() => api(`/api/admin/hierarquia/regionais/${regional.id}/distritos`, { method: 'POST', body: { nome } }));

  return (
    <Card className="hq-card hq-distrito">
      <div className="hq-linha">
        <h3 className="hq-titulo">{regional.nome}</h3>
        <button type="button" className="icon-btn" aria-label="Excluir regional" onClick={removerRegional}><Trash2 size={14} /></button>
      </div>

      <div className="hq-secao">
        <div className="hq-secao-titulo">Distritos</div>
        {regional.distritos.map((dist) => (
          <DistritoRow key={dist.id} distrito={dist} users={users} supervisorUserIds={supervisorUserIds} liderUserIds={liderUserIds}
            supervisores={supervisoresPorDistrito.get(dist.id) || []}
            lideresPorSupervisor={lideresPorSupervisor} auditoresPorLider={auditoresPorLider} acao={acao} />
        ))}
        {!regional.distritos.length && <p className="muted small">Nenhum distrito cadastrado ainda.</p>}
        <NovoNome placeholder="Novo distrito (cidade)…" onAdd={addDistrito} />
      </div>
    </Card>
  );
}

export default function Hierarquia() {
  const [d, setD] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');

  const load = () => api('/api/admin/hierarquia').then(setD);
  useEffect(() => { load(); api('/api/admin/users').then((us) => setUsers(us.filter((u) => u.active))); }, []);

  const acao = async (fn) => {
    setError('');
    try { await fn(); await load(); } catch (e) { setError(e.message); }
  };
  const addRegional = (nome) => acao(() => api('/api/admin/hierarquia/regionais', { method: 'POST', body: { nome } }));

  if (!d) return <p className="muted">Carregando…</p>;

  const supervisoresPorDistrito = new Map();
  for (const s of d.supervisores) { if (!supervisoresPorDistrito.has(s.distrito_id)) supervisoresPorDistrito.set(s.distrito_id, []); supervisoresPorDistrito.get(s.distrito_id).push(s); }
  const lideresPorSupervisor = new Map();
  for (const l of d.lideres) { if (!lideresPorSupervisor.has(l.supervisor_id)) lideresPorSupervisor.set(l.supervisor_id, []); lideresPorSupervisor.get(l.supervisor_id).push(l); }
  const auditoresPorLider = new Map();
  for (const a of d.auditores) { if (!auditoresPorLider.has(a.lider_id)) auditoresPorLider.set(a.lider_id, []); auditoresPorLider.get(a.lider_id).push(a); }
  // uma conta não pode ser supervisor E líder ao mesmo tempo, mas PODE ser supervisor em vários distritos,
  // ou líder sob vários supervisores — por isso cada tela (distrito/supervisor) filtra à parte quem já está
  // vinculado ALI (ver DistritoRow/SupervisorBlock), e aqui só ficam os dois conjuntos para a checagem cruzada.
  const supervisorUserIds = new Set(d.supervisores.map((s) => s.user_id));
  const liderUserIds = new Set(d.lideres.map((l) => l.user_id));

  return (
    <>
      <p className="muted">Regional (fixo: BCERO, BPRSC, BRSSO) &gt; Distrito (a cidade) e, vinculada ao Distrito, Supervisor
        &gt; Líder &gt; Auditor. Um líder só pode escolher, em Adiantamento, Viagem, Frotas e Equipamentos, os auditores
        vinculados a ele aqui. Enquanto um líder não tiver nenhum vínculo cadastrado, ele continua vendo todo mundo (não
        quebra o uso enquanto a hierarquia não foi toda cadastrada). Uma pessoa pode ser supervisor(a) em mais de um
        distrito, ou líder sob mais de um supervisor — mas não pode ser supervisor e líder ao mesmo tempo.</p>
      <Alert>{error}</Alert>

      <div className="hq-secao">
        <NovoNome placeholder="Nova regional (ex.: BPRSC)…" onAdd={addRegional} />
      </div>

      {d.regionais.map((reg) => (
        <RegionalCard key={reg.id} regional={reg} users={users} supervisorUserIds={supervisorUserIds} liderUserIds={liderUserIds}
          supervisoresPorDistrito={supervisoresPorDistrito} lideresPorSupervisor={lideresPorSupervisor} auditoresPorLider={auditoresPorLider} acao={acao} />
      ))}
      {!d.regionais.length && <p className="muted">Nenhuma regional cadastrada ainda.</p>}
    </>
  );
}
