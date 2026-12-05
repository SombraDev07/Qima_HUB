// Vínculo líder → auditor e emissão dos termos de responsabilidade.
//  - líder de um equipamento = conta em equipamentos_itens.solicitante_id
//  - auditor = pessoa do banco da Contratação (equipamentos_itens.auditor_id)
//  - "com o líder" = em uso, sem auditor e sem outro nome no campo colaborador
//  - "outra pessoa" = nome no campo colaborador que não é auditor: também tem termo, só com o nome
const EM_USO = "status IN ('em_uso','devolucao_pendente')";
const COLS = 'id, tipo, modelo, patrimonio, serie, hostname, so, mac, datto, headset, kit, colaborador, auditor_id, status, solicitacao_id';
const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const comLider = (e, lider) => !e.auditor_id && (!e.colaborador || igual(e.colaborador, lider.name));
const deOutro = (e, lider) => !e.auditor_id && !comLider(e, lider);
const nomesDeOutros = (itens, lider) => {
  const m = new Map();
  for (const e of itens) if (deOutro(e, lider) && !m.has(e.colaborador.trim().toLowerCase())) m.set(e.colaborador.trim().toLowerCase(), e.colaborador);
  return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
};
const numeros = (v) => v.map(Number).filter(Number.isInteger).join(',') || '0';
// só entra no termo o e-mail da empresa; e-mail pessoal do banco de candidatos não sai
const corporativo = (email) => (/@([\w-]+\.)*qima(\.[a-z]+)+$/i.test(email || '') ? email : '');

const tipoDe = (auditorId, nome, estoque) => (auditorId ? 'auditor' : nome ? 'pessoa' : estoque ? 'estoque' : 'lider');

const detalheDe = (a) => [a.funcao, a.cidade].filter(Boolean).join(' · ');

const doTermo = (e) => ({
  id: e.id, tipo: e.tipo, modelo: e.modelo, patrimonio: e.patrimonio, serie: e.serie, hostname: e.hostname, so: e.so, mac: e.mac,
  datto: e.datto, headset: e.headset, kit: e.kit,
});

export function criarVinculos({ auditoresDoLider }) {
  const conta = (t, id) => t.get('SELECT id, name, email FROM users WHERE id = ?', id);
  const doLider = (t, liderId) => t.all(`SELECT ${COLS} FROM equipamentos_itens WHERE solicitante_id = ? AND ${EM_USO} ORDER BY tipo, patrimonio`, liderId);

  /** Líderes que podem ser informados no Administrativo: os da Hierarquia e, marcado à parte, quem já tem equipamento sem estar nela. */
  const lideres = (t) => t.all(`SELECT u.id, u.name AS nome, u.id IN (SELECT user_id FROM hierarquia_lideres) AS na_hierarquia FROM users u WHERE u.active AND (
      u.id IN (SELECT user_id FROM hierarquia_lideres) OR u.id IN (SELECT solicitante_id FROM equipamentos_itens WHERE solicitante_id IS NOT NULL))
    ORDER BY na_hierarquia DESC, u.name`);

  const administrador = async (t, id) => !!(await t.get('SELECT 1 AS x FROM users WHERE id = ? AND is_admin', id));

  /**
   * Pessoas a quem o líder pode passar equipamento: os auditores dele em Administração › Hierarquia.
   * O administrador do HUB não depende da Hierarquia: todo o banco da Contratação fica vinculado a ele.
   */
  async function auditoresDisponiveis(t, liderId) {
    let filtro = '';
    if (!(await administrador(t, liderId))) {
      const ids = await auditoresDoLider(liderId, t);
      if (!ids?.length) return [];
      filtro = ` AND id IN (${numeros(ids)})`;
    }
    return t.all(`SELECT id, nome, funcao, cidade FROM contratacao_banco WHERE NOT demitido${filtro} ORDER BY nome LIMIT 5000`);
  }

  /**
   * Retrato do termo de uma pessoa hoje; null se ela não estiver com nenhum equipamento.
   * auditorId: auditor da Hierarquia · nome: outra pessoa (só o nome sai no termo) · nenhum dos dois: o líder.
   * estoque: termo do líder com tudo o que está sob a responsabilidade dele, dizendo com quem está cada item.
   */
  async function retrato(t, lider, itens, auditorId, nome, estoque = false) {
    const meus = estoque ? itens : itens.filter((e) => (auditorId ? e.auditor_id === auditorId : nome ? deOutro(e, lider) && igual(e.colaborador, nome) : comLider(e, lider)));
    if (!meus.length) return null;
    let p = null;
    if (auditorId) p = await t.get('SELECT nome, email, funcao, cidade FROM contratacao_banco WHERE id = ?', auditorId);
    else if (!nome) p = await t.get('SELECT funcao, cidade FROM contratacao_banco WHERE lower(email) = lower(?)', lider.email);
    if (auditorId && !p) return null;
    const base = await t.get('SELECT base FROM equipamentos_itens WHERE id = ?', meus[0].id);
    return {
      tipo: tipoDe(auditorId, nome, estoque),
      local: p?.cidade || base?.base || '',
      lider: lider.name,
      pessoa: {
        nome: auditorId ? p.nome : nome ? meus[0].colaborador : lider.name,
        email: auditorId ? corporativo(p.email) : nome ? '' : lider.email,
        cargo: p?.funcao || '', unidade: p?.cidade || '',
      },
      itens: meus.map((e) => (estoque ? { ...doTermo(e), com: comLider(e, lider) ? '' : e.colaborador } : doTermo(e))),
    };
  }

  const ultimo = (t, liderId, auditorId, nome, estoque = false) => t.get(`SELECT id, numero, nome, chave, created_at FROM equipamentos_termos
    WHERE lider_id = ? AND auditor_id IS NOT DISTINCT FROM ?::int AND dados->>'tipo' = ?
      AND (?::text IS NULL OR lower(nome) = lower(?::text)) ORDER BY id DESC LIMIT 1`, liderId, auditorId, tipoDe(auditorId, nome, estoque), nome, nome);
  const resumo = (x) => ({ id: x.id, numero: x.numero, nome: x.nome, created_at: x.created_at });

  /** Emite o termo; se nada mudou desde o último dessa pessoa, devolve o mesmo (mesmo número para assinar). */
  async function emitir(t, liderId, auditorId, user, nome = null, estoque = false) {
    const lider = await conta(t, liderId);
    if (!lider) return null;
    const dados = await retrato(t, lider, await doLider(t, liderId), auditorId, nome, estoque);
    if (!dados) return null;
    const chave = JSON.stringify(dados);
    const anterior = await ultimo(t, liderId, auditorId, nome, estoque);
    if (anterior?.chave === chave) return resumo(anterior);
    const novo = await t.get(`INSERT INTO equipamentos_termos (lider_id, auditor_id, nome, dados, chave, criado_por, criado_por_nome)
      VALUES (?, ?, ?, ?::text::jsonb, ?, ?, ?) RETURNING id`, liderId, auditorId, dados.pessoa.nome, chave, chave, user.id, user.name);
    return resumo(await t.get(`UPDATE equipamentos_termos SET numero = 'TR-' || lpad(id::text, 4, '0') WHERE id = ?
      RETURNING id, numero, nome, created_at`, novo.id));
  }

  /** Um termo para cada pessoa que está com algum dos equipamentos do líder que passam no filtro. */
  async function emitirTodos(t, liderId, user, filtro = () => true) {
    const lider = await conta(t, liderId);
    if (!lider) return { termos: [] };
    const itens = (await doLider(t, liderId)).filter(filtro);
    const pessoas = [
      ...(itens.some((e) => comLider(e, lider)) ? [[null, null]] : []),
      ...[...new Set(itens.map((e) => e.auditor_id).filter(Boolean))].map((id) => [id, null]),
      ...nomesDeOutros(itens, lider).map((nome) => [null, nome]),
    ];
    const termos = [];
    for (const [auditorId, nome] of pessoas) {
      const x = await emitir(t, liderId, auditorId, user, nome);
      if (x) termos.push(x);
    }
    return { termos };
  }

  /** Quem já aparece pelo nome e hoje é auditor do líder (cadastrado depois) passa a ficar vinculado. */
  async function ligarAuditores(t, liderId, itemIds) {
    const lider = await conta(t, liderId);
    const disponiveis = await auditoresDisponiveis(t, liderId);
    for (const e of (await doLider(t, liderId)).filter((x) => itemIds.includes(x.id) && deOutro(x, lider))) {
      const mesmos = disponiveis.filter((a) => igual(a.nome, e.colaborador));
      if (mesmos.length === 1) await t.run('UPDATE equipamentos_itens SET auditor_id = ?, updated_at = now() WHERE id = ?', mesmos[0].id, e.id);
    }
  }

  /** O líder e todos os responsáveis dele (auditores e outras pessoas), para as caixas de escolha. */
  function responsaveisDe(p) {
    const pessoa = (chave, tipo, nome, x, extra = {}) => ({ chave, tipo, nome, qtd: x.itens.length, termo: x.termo, ...extra });
    const detalhe = (id) => { const a = p.disponiveis.find((x) => x.id === id); return a ? detalheDe(a) : ''; };
    return {
      responsaveis: [
        pessoa('', 'lider', p.lider.nome, p.comigo),
        ...p.auditores.map((a) => pessoa(`a:${a.id}`, 'auditor', a.nome, a, { auditor_id: a.id, detalhe: detalhe(a.id) })),
        ...p.pessoas.map((x) => pessoa(`p:${x.nome}`.toLowerCase(), 'pessoa', x.nome, x)),
      ],
      tem_auditores: p.disponiveis.length > 0,
      sem_equipamento: p.disponiveis.filter((a) => !p.auditores.some((x) => x.id === a.id)).map((a) => ({ chave: `a:${a.id}`, auditor_id: a.id, tipo: 'auditor', nome: a.nome, detalhe: detalheDe(a) })),
    };
  }

  /** Chave de com quem está o equipamento: '' líder · a:ID auditor · p:nome outra pessoa. */
  const comQuem = (e, meus) => (e.auditor_id ? `a:${e.auditor_id}` : meus.has(e.id) ? '' : `p:${e.colaborador}`.toLowerCase());

  /** Equipamentos de um pedido do líder e todos os responsáveis dele. */
  async function doPedido(t, liderId, solicitacaoId) {
    const p = await painel(t, liderId);
    const itens = await t.all(`SELECT ${COLS} FROM equipamentos_itens WHERE solicitacao_id = ? AND solicitante_id = ? ORDER BY tipo, patrimonio`, solicitacaoId, liderId);
    const meus = new Set(p.comigo.itens.map((e) => e.id));
    return { itens: itens.map((e) => ({ ...e, com: comQuem(e, meus) })), ...responsaveisDe(p) };
  }

  /** Estoque do líder: tudo o que está sob a responsabilidade dele, anexado ou não a alguém. */
  async function meusEquipamentos(t, liderId) {
    const p = await painel(t, liderId);
    const meus = new Set(p.comigo.itens.map((e) => e.id));
    const itens = (await doLider(t, liderId)).map((e) => ({ ...e, com: comQuem(e, meus) }));
    return { itens, ...responsaveisDe(p), estoque: p.estoque, termos: p.termos };
  }

  /** Líder identificado pelo nome do responsável: um líder da hierarquia, ou o único líder desse auditor. */
  async function liderPeloNome(t, nome) {
    let achados = await t.all(`SELECT DISTINCT u.id FROM hierarquia_lideres l JOIN users u ON u.id = l.user_id
      WHERE u.active AND lower(btrim(u.name)) = lower(?)`, nome);
    if (!achados.length) {
      achados = await t.all(`SELECT DISTINCT l.user_id AS id FROM hierarquia_auditores a JOIN hierarquia_lideres l ON l.id = a.lider_id
        JOIN contratacao_banco b ON b.id = a.banco_id WHERE NOT b.demitido AND lower(btrim(b.nome)) = lower(?)`, nome);
    }
    return achados.length === 1 ? achados[0].id : null;
  }

  /** Conta do Administrativo que não é líder: pedido criado por ela não a torna líder do auditor. */
  const soAdministrativo = async (t, id) => !!(await t.get(`SELECT 1 AS x FROM user_modules um WHERE um.user_id = ? AND um.module_key = 'equipamentos'
    AND um.role IN ('central','ambos') AND NOT EXISTS (SELECT 1 FROM hierarquia_lideres l WHERE l.user_id = um.user_id)`, id));

  /**
   * Chamado depois que o nome do responsável muda: acerta o líder e o auditor de cada equipamento e emite o termo
   * de quem acabou de receber como auditor. Nome repetido no banco não é vinculado (o líder escolhe no painel).
   */
  async function sincronizar(t, itemIds, user) {
    if (!itemIds.length) return [];
    const itens = await t.all(`SELECT id, solicitante_id, colaborador, auditor_id FROM equipamentos_itens WHERE id IN (${numeros(itemIds)}) AND ${EM_USO}`);
    const novos = new Map(); // "líder:auditor" → [líder, auditor]
    for (const e of itens) {
      let liderId = e.solicitante_id;
      const semLider = !liderId || await soAdministrativo(t, liderId);
      const achado = semLider && e.colaborador ? await liderPeloNome(t, e.colaborador) : null;
      if (achado) liderId = achado;
      if (!liderId) continue;
      const lider = await conta(t, liderId);
      let auditorId = null;
      if ((!semLider || achado || await administrador(t, liderId)) && e.colaborador && lider && !igual(e.colaborador, lider.name)) {
        const mesmos = (await auditoresDisponiveis(t, liderId)).filter((a) => igual(a.nome, e.colaborador));
        if (mesmos.some((a) => a.id === e.auditor_id)) auditorId = e.auditor_id;
        else if (mesmos.length === 1) auditorId = mesmos[0].id;
      }
      if (auditorId === e.auditor_id && liderId === e.solicitante_id) continue;
      await t.run('UPDATE equipamentos_itens SET solicitante_id = ?, auditor_id = ?, updated_at = now() WHERE id = ?', liderId, auditorId, e.id);
      if (auditorId && auditorId !== e.auditor_id) novos.set(`${liderId}:${auditorId}`, [liderId, auditorId]);
    }
    const termos = [];
    for (const [liderId, auditorId] of novos.values()) {
      const x = await emitir(t, liderId, auditorId, user);
      if (x) termos.push(x);
    }
    return termos;
  }

  /** O que está com o líder, com cada auditor e com outras pessoas, e a situação do termo de cada um. */
  async function painel(t, liderId) {
    const lider = await conta(t, liderId);
    if (!lider) return { lider: null, comigo: { itens: [] }, auditores: [], outros: [], pessoas: [], disponiveis: [], termos: [] };
    const itens = await doLider(t, liderId);
    const situacao = async (auditorId, nome = null, estoque = false) => {
      const dados = await retrato(t, lider, itens, auditorId, nome, estoque);
      const x = dados ? await ultimo(t, liderId, auditorId, nome, estoque) : null;
      return x && x.chave === JSON.stringify(dados) ? resumo(x) : null; // só o termo que ainda bate com o que a pessoa tem
    };
    // todos os auditores da Hierarquia (mesmo sem equipamento) e quem ainda tem equipamento, mesmo que já tenha saído dela.
    // Para o administrador (banco inteiro) a lista mostra só quem tem equipamento; os demais ficam nas caixas de escolha.
    const disponiveis = await auditoresDisponiveis(t, liderId);
    const todos = await administrador(t, liderId);
    const nomes = new Map(todos ? [] : disponiveis.map((a) => [a.id, a.nome]));
    for (const e of itens) if (e.auditor_id && !nomes.has(e.auditor_id)) nomes.set(e.auditor_id, disponiveis.find((a) => a.id === e.auditor_id)?.nome || e.colaborador);
    const auditores = [];
    for (const [id, nome] of nomes) {
      const meus = itens.filter((e) => e.auditor_id === id);
      auditores.push({ id, nome, itens: meus, termo: meus.length ? await situacao(id) : null });
    }
    const pessoas = [];
    for (const nome of nomesDeOutros(itens, lider)) {
      pessoas.push({ nome, itens: itens.filter((e) => deOutro(e, lider) && igual(e.colaborador, nome)), termo: await situacao(null, nome) });
    }
    return {
      lider: { id: lider.id, nome: lider.name },
      comigo: { itens: itens.filter((e) => comLider(e, lider)), termo: await situacao(null) },
      auditores: auditores.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')),
      outros: itens.filter((e) => deOutro(e, lider)),
      pessoas,
      estoque: await situacao(null, null, true),
      disponiveis,
      termos: await t.all('SELECT id, numero, nome, created_at FROM equipamentos_termos WHERE lider_id = ? ORDER BY id DESC LIMIT 20', liderId),
    };
  }

  return { lideres, auditoresDisponiveis, emitir, emitirTodos, ligarAuditores, sincronizar, painel, doPedido, meusEquipamentos };
}
