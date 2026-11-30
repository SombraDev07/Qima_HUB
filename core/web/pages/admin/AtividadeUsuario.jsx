// Administração › Contas › uma pessoa: se está online, tempo de uso, onde usa e o que fez.
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, Info } from 'lucide-react';
import { api } from '../../shared/api.js';
import { fmtDateTime, addDays } from '../../shared/kit.jsx';
import { Alert, Badge, Button, Card, Field } from '../../shared/ui.jsx';
import { ORIGEM, quando, useAoVivo, Situacao } from './presenca.jsx';

const JANELAS = [['hoje', 'Hoje'], ['d7', '7 dias'], ['d30', '30 dias']];
const hojeBrasilia = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function duracao(seg, houve = false) {
  if (seg < 60) return seg > 0 || houve ? 'menos de 1 min' : '—';
  const min = Math.round(seg / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function TabelaUso({ titulo, linhas, nome }) {
  return (
    <Card className="table-card">
      <table className="table adm-uso">
        <thead><tr><th>{titulo}</th>{JANELAS.map(([k, r]) => <th key={k}>{r}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.chave}>
              <td className="cell-strong">{nome(l)}</td>
              {JANELAS.map(([k]) => (
                <td key={k}>
                  <div>{duracao(l[k].segundos)}</div>
                  {l[k].acoes > 0 && <div className="muted small">{plural(l[k].acoes, 'ação', 'ações')}</div>}
                </td>
              ))}
            </tr>
          ))}
          {!linhas.length && <tr><td colSpan={4} className="muted center">Sem uso registrado nos últimos 30 dias</td></tr>}
        </tbody>
      </table>
    </Card>
  );
}

function ComoCalculado({ d }) {
  return (
    <Card className="adm-nota">
      <b><Info size={15} /> Como estes números são calculados (são estimativas)</b>
      <ul className="small">
        <li><b>Online</b>: houve atividade nos últimos {d.online_min} minutos e a pessoa não saiu da conta.</li>
        <li><b>Tempo de uso</b>: soma dos períodos em que há atividade. No site conta mexer no mouse, teclado, toque ou rolagem, e abrir ou salvar telas; no app, só abrir ou salvar telas, então o tempo do app tende a ficar abaixo do real. Uma pausa de mais de {d.pausa_min} minutos encerra o período. Ler uma tela parada não conta, e telas que se atualizam sozinhas não contam. Um acesso muito curto aparece como “menos de 1 min”.</li>
        <li><b>Acessos</b>: vezes em que a pessoa voltou a usar depois de mais de {d.visita_min} minutos parada. <b>Logins</b>: vezes em que digitou e-mail e senha.</li>
        <li>Site e app usados ao mesmo tempo contam uma vez no total (nas tabelas por sistema e por origem, cada um conta o seu).</li>
        <li>{d.desde ? <>O tempo de uso é medido desde <b>{quando(d.desde)}</b>.</> : 'A medição de tempo de uso ainda não tem registros.'} Antes disso não há tempo de uso. Na linha do tempo, o que for anterior vem só do histórico que os sistemas já gravavam.</li>
        <li>Presença e registro de ações são apagados após <b>{d.retencao_dias} dias</b>. Os históricos dos sistemas e a trilha de segurança seguem as regras de cada um.</li>
        <li>São dados pessoais (LGPD): use só para a administração e a segurança do HUB e informe a equipe de que o uso é registrado. Esta consulta também fica registrada.</li>
      </ul>
    </Card>
  );
}

function LinhaDoTempo({ id, sistemas }) {
  const [filtro, setFiltro] = useState(() => ({ de: addDays(hojeBrasilia(), -29), ate: hojeBrasilia(), modulo: '', limite: 100 }));
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const mudar = (p) => setFiltro((f) => ({ ...f, limite: 100, ...p }));

  const carregar = useCallback(async (vivo = () => true) => {
    setBusy(true);
    try {
      const r = await api(`/api/admin/users/${id}/atividade?${new URLSearchParams(filtro)}`);
      if (vivo()) { setDados(r); setErro(''); }
    } catch (e) { if (vivo()) { setDados(null); setErro(e.message); } } finally { if (vivo()) setBusy(false); }
  }, [id, filtro]);
  // resposta de um filtro antigo que chega atrasada é descartada
  useEffect(() => { let atual = true; if (filtro.de && filtro.ate) carregar(() => atual); return () => { atual = false; }; }, [carregar]);

  const dias = [];
  for (const e of dados?.eventos || []) {
    const dia = new Date(e.quando).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    if (dias[dias.length - 1]?.dia !== dia) dias.push({ dia, eventos: [] });
    dias[dias.length - 1].eventos.push(e);
  }

  return (
    <>
      <h3 className="adm-h3">O que fez</h3>
      <Card className="adm-filtros">
        <Field label="De"><input type="date" value={filtro.de} max={filtro.ate} onChange={(e) => mudar({ de: e.target.value })} /></Field>
        <Field label="Até"><input type="date" value={filtro.ate} min={filtro.de} onChange={(e) => mudar({ ate: e.target.value })} /></Field>
        <Field label="Sistema">
          <select value={filtro.modulo} onChange={(e) => mudar({ modulo: e.target.value })}>
            <option value="">Todos</option>
            <option value="hub">Início, conta e administração</option>
            {sistemas.map((m) => <option key={m.key} value={m.key}>{m.title}</option>)}
          </select>
        </Field>
        <div className="adm-chips">
          {[[1, 'Hoje'], [7, '7 dias'], [30, '30 dias'], [90, '90 dias']].map(([n, rotulo]) => {
            const de = addDays(hojeBrasilia(), -(n - 1));
            const ligado = filtro.de === de && filtro.ate === hojeBrasilia();
            return <button type="button" key={n} className={ligado ? 'on' : ''} onClick={() => mudar({ de, ate: hojeBrasilia() })}>{rotulo}</button>;
          })}
        </div>
        <Button variant="outline" onClick={() => carregar()} disabled={busy}><RefreshCw size={14} /> Atualizar</Button>
      </Card>

      <Alert>{erro}</Alert>
      {dados?.falhas?.length > 0 && <Alert>Não foi possível ler o histórico de: {dados.falhas.join(', ')}.</Alert>}
      {dados?.nome_repetido && <p className="muted small">Há outra conta com o mesmo nome: o histórico antigo de Equipamentos, que guarda só o nome, não é mostrado.</p>}

      <Card className="adm-tempo">
        {!dados && !erro && <p className="muted center">Carregando…</p>}
        {dados && !dados.eventos.length && <p className="muted center">Nada registrado neste período.</p>}
        {dias.map((g) => (
          <section key={g.dia}>
            <h4 className="adm-h4">{g.dia}</h4>
            <ul>
              {g.eventos.map((e, i) => (
                <li key={`${e.quando}-${i}`}>
                  <time dateTime={e.quando}>{new Date(e.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
                  <div>
                    <div>
                      <b>{e.titulo}</b>{e.alvo && <> · {e.alvo}</>}{e.vezes > 1 && <span className="muted"> ({e.vezes} vezes seguidas)</span>}
                    </div>
                    <div className="adm-tempo-meta">
                      <span className="tag">{e.modulo === 'hub' ? 'HUB' : e.modulo_titulo}</span>
                      {e.origem && <span className="muted small">{ORIGEM[e.origem] || e.origem}</span>}
                      {!e.registro && <span className="muted small">{e.seguranca ? 'trilha de segurança' : 'histórico do sistema'}{e.pelo_nome ? ' · identificado pelo nome' : ''}</span>}
                    </div>
                    {e.detalhes.map((x, k) => (
                      <div key={k} className="adm-tempo-det small">{[x.ref, x.texto, x.detalhe].filter(Boolean).join(' · ')}</div>
                    ))}
                    {e.mais_detalhes > 0 && <div className="adm-tempo-det small muted">e mais {e.mais_detalhes}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {dados?.mais && (filtro.limite < 1000
          ? <div className="center"><Button variant="outline" disabled={busy} onClick={() => setFiltro((f) => ({ ...f, limite: Math.min(1000, f.limite + 200) }))}>Mostrar mais</Button></div>
          : <p className="muted small center">Há mais itens. Reduza o período para ver os anteriores.</p>)}
      </Card>
    </>
  );
}

export default function AtividadeUsuario({ id, sistemas, onVoltar }) {
  const { dados: d, erro } = useAoVivo(`/api/admin/users/${id}/uso`);
  const u = d?.conta;

  return (
    <div className="adm-pessoa">
      <button type="button" className="adm-voltar" onClick={onVoltar}><ArrowLeft size={16} /> Todas as contas</button>
      <Alert>{erro}</Alert>
      {!d && !erro && <p className="muted">Carregando…</p>}
      {u && (
        <>
          <Card className="adm-pessoa-topo">
            <div>
              <h2>{u.name}</h2>
              <div className="muted small">{u.email} · conta criada em {fmtDateTime(u.created_at)}</div>
              <div className="tags">
                {u.active ? <Badge tone="success">Ativa</Badge> : <Badge tone="muted">Inativa</Badge>}
                {u.is_admin && <Badge tone="brand">Admin</Badge>}
              </div>
            </div>
            <div className="adm-pessoa-agora">
              {d.disponivel && <Situacao p={d.presenca} />}
              {d.presenca?.online && d.presenca.onde.length > 1 && <div className="muted small">Também em: {d.presenca.onde.slice(1).map((x) => `${ORIGEM[x.origem] || x.origem} (${x.modulo_titulo})`).join(', ')}</div>}
              {d.presenca && <div className="muted small">Última atividade: {quando(d.presenca.ultima)}</div>}
              <div className="muted small">{plural(d.conectado.sessoes_site, 'sessão aberta no site', 'sessões abertas no site')} · {plural(d.conectado.aparelhos.length, 'aparelho conectado ao app', 'aparelhos conectados ao app')}</div>
              {d.conectado.aparelhos.map((x) => <div key={x.id} className="muted small">{x.dispositivo || 'Aparelho'} · conectado em {fmtDateTime(x.created_at)}</div>)}
            </div>
          </Card>

          {!d.disponivel ? (
            <Alert kind="info">A medição de presença e tempo de uso ainda não está ligada neste banco (falta rodar a migração). A linha do tempo abaixo mostra o que os sistemas já registravam.</Alert>
          ) : (
            <>
              <div className="adm-cartoes">
                {JANELAS.map(([k, rotulo]) => {
                  const t = d.tempo[k];
                  return (
                    <Card key={k} className="adm-cartao">
                      <div className="adm-h4">{rotulo}</div>
                      <div className="adm-cartao-tempo">{duracao(t.segundos, t.acessos > 0)}</div>
                      <div className="muted small">{plural(t.acessos, 'acesso', 'acessos')} · {plural(t.logins, 'login', 'logins')}</div>
                      <div className="muted small">{plural(t.acoes, 'ação', 'ações')}{k !== 'hoje' && ` · usou em ${plural(t.dias_com_uso, 'dia', 'dias')}`}</div>
                    </Card>
                  );
                })}
              </div>
              <div className="adm-duas">
                <TabelaUso titulo="Uso por sistema" linhas={d.por_sistema} nome={(l) => l.titulo} />
                <TabelaUso titulo="Por origem" linhas={d.por_origem} nome={(l) => ORIGEM[l.chave] || l.chave} />
              </div>
            </>
          )}
          <ComoCalculado d={d} />
          <LinhaDoTempo id={id} sistemas={sistemas} />
        </>
      )}
    </div>
  );
}
