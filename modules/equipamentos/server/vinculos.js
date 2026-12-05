// Vínculo líder → auditor e emissão dos termos de responsabilidade.
//  - líder de um equipamento = conta em equipamentos_itens.solicitante_id
//  - auditor = pessoa do banco da Contratação (equipamentos_itens.auditor_id)
//  - "com o líder" = em uso, sem auditor e sem outro nome no campo colaborador
const EM_USO = "status IN ('em_uso','devolucao_pendente')";
const COLS = 'id, tipo, modelo, patrimonio, serie, hostname, so, mac, datto, headset, kit, colaborador, auditor_id, status, solicitacao_id';
const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const comLider = (e, lider) => !e.auditor_id && (!e.colaborador || igual(e.colaborador, lider.name));
const numeros = (v) => v.map(Number).filter(Number.isInteger).join(',') || '0';
// só entra no termo o e-mail da empresa; e-mail pessoal do banco de candidatos não sai
const corporativo = (email) => (/@([\w-]+\.)*qima(\.[a-z]+)+$/i.test(email || '') ? email : '');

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

  /** Auditores do líder em Administração › Hierarquia. Quem não tem auditor cadastrado lá não passa equipamento. */
  async function auditoresDisponiveis(t, liderId) {
    const ids = await auditoresDoLider(liderId, t);
    if (!ids?.length) return [];
    return t.all(`SELECT id, nome, funcao, cidade FROM contratacao_banco WHERE NOT demitido AND id IN (${numeros(ids)}) ORDER BY nome`);
  }

  /** Retrato do termo de uma pessoa hoje; null se ela não estiver com nenhum equipamento. */
  async function retrato(t, lider, auditorId, itens) {
    const meus = itens.filter((e) => (auditorId ? e.auditor_id === auditorId : comLider(e, lider)));
    if (!meus.length) return null;
    const p = auditorId
      ? await t.get('SELECT nome, email, funcao, cidade FROM contratacao_banco WHERE id = ?', auditorId)
      : await t.get('SELECT funcao, cidade FROM contratacao_banco WHERE lower(email) = lower(?)', lider.email);
    if (auditorId && !p) return null;
    const base = await t.get('SELECT base FROM equipamentos_itens WHERE id = ?', meus[0].id);
    return {
      tipo: auditorId ? 'auditor' : 'lider',
      local: p?.cidade || base?.base || '',
      lider: lider.name,
      pessoa: {
        nome: auditorId ? p.nome : lider.name, email: auditorId ? corporativo(p.email) : lider.email,
        cargo: p?.funcao || '', unidade: p?.cidade || '',
      },
      itens: meus.map(doTermo),
    };
  }

  const ultimo = (t, liderId, auditorId) => t.get(`SELECT id, numero, nome, chave, created_at FROM equipamentos_termos
    WHERE lider_id = ? AND auditor_id IS NOT DISTINCT FROM ?::int ORDER BY id DESC LIMIT 1`, liderId, auditorId);
  const resumo = (x) => ({ id: x.id, numero: x.numero, nome: x.nome, created_at: x.created_at });

  /** Emite o termo; se nada mudou desde o último dessa pessoa, devolve o mesmo (mesmo número para assinar). */
  async function emitir(t, liderId, auditorId, user) {
    const lider = await conta(t, liderId);
    if (!lider) return null;
    const dados = await retrato(t, lider, auditorId, await doLider(t, liderId));
    if (!dados) return null;
    const chave = JSON.stringify(dados);
    const anterior = await ultimo(t, liderId, auditorId);
    if (anterior?.chave === chave) return resumo(anterior);
    const novo = await t.get(`INSERT INTO equipamentos_termos (lider_id, auditor_id, nome, dados, chave, criado_por, criado_por_nome)
      VALUES (?, ?, ?, ?::text::jsonb, ?, ?, ?) RETURNING id`, liderId, auditorId, dados.pessoa.nome, chave, chave, user.id, user.name);
    return resumo(await t.get(`UPDATE equipamentos_termos SET numero = 'TR-' || lpad(id::text, 4, '0') WHERE id = ?
      RETURNING id, numero, nome, created_at`, novo.id));
  }

  /** Termos de todos que estão com equipamento do líder (ou só dos que têm item daquele pedido): um por pessoa. */
  async function emitirTodos(t, liderId, user, solicitacaoId = null) {
    const lider = await conta(t, liderId);
    if (!lider) return { termos: [], sem_vinculo: 0 };
    const itens = (await doLider(t, liderId)).filter((e) => !solicitacaoId || e.solicitacao_id === solicitacaoId);
    const pessoas = [...(itens.some((e) => comLider(e, lider)) ? [null] : []), ...new Set(itens.map((e) => e.auditor_id).filter(Boolean))];
    const termos = [];
    for (const auditorId of pessoas) {
      const x = await emitir(t, liderId, auditorId, user);
      if (x) termos.push(x);
    }
    return { termos, sem_vinculo: itens.filter((e) => !e.auditor_id && !comLider(e, lider)).length };
  }

  /** Equipamentos de um pedido do líder, com quem está cada um e os termos em dia dessas pessoas. */
  async function doPedido(t, liderId, solicitacaoId) {
    const p = await painel(t, liderId);
    const itens = await t.all(`SELECT ${COLS} FROM equipamentos_itens WHERE solicitacao_id = ? AND solicitante_id = ? ORDER BY tipo, patrimonio`, solicitacaoId, liderId);
    const meus = new Set(p.comigo.itens.map((e) => e.id));
    const tem = (lista) => lista.some((e) => e.solicitacao_id === solicitacaoId);
    return {
      itens: itens.map((e) => ({ ...e, com_lider: meus.has(e.id) })),
      disponiveis: p.disponiveis,
      pessoas: [
        ...(tem(p.comigo.itens) ? [{ auditor_id: null, nome: p.lider.nome, qtd: p.comigo.itens.length, termo: p.comigo.termo }] : []),
        ...p.auditores.filter((a) => tem(a.itens)).map((a) => ({ auditor_id: a.id, nome: a.nome, qtd: a.itens.length, termo: a.termo })),
      ],
    };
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
      if ((!semLider || achado) && e.colaborador && lider && !igual(e.colaborador, lider.name)) {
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
    if (!lider) return { lider: null, comigo: { itens: [] }, auditores: [], outros: [], disponiveis: [], termos: [] };
    const itens = await doLider(t, liderId);
    const situacao = async (auditorId) => {
      const dados = await retrato(t, lider, auditorId, itens);
      const x = dados ? await ultimo(t, liderId, auditorId) : null;
      return x && x.chave === JSON.stringify(dados) ? resumo(x) : null; // só o termo que ainda bate com o que a pessoa tem
    };
    // todos os auditores da Hierarquia (mesmo sem equipamento) e quem ainda tem equipamento, mesmo que já tenha saído dela
    const disponiveis = await auditoresDisponiveis(t, liderId);
    const nomes = new Map(disponiveis.map((a) => [a.id, a.nome]));
    for (const e of itens) if (e.auditor_id && !nomes.has(e.auditor_id)) nomes.set(e.auditor_id, e.colaborador);
    const auditores = [];
    for (const [id, nome] of nomes) {
      const meus = itens.filter((e) => e.auditor_id === id);
      auditores.push({ id, nome, itens: meus, termo: meus.length ? await situacao(id) : null });
    }
    return {
      lider: { id: lider.id, nome: lider.name },
      comigo: { itens: itens.filter((e) => comLider(e, lider)), termo: await situacao(null) },
      auditores: auditores.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')),
      outros: itens.filter((e) => !e.auditor_id && !comLider(e, lider)),
      disponiveis,
      termos: await t.all('SELECT id, numero, nome, created_at FROM equipamentos_termos WHERE lider_id = ? ORDER BY id DESC LIMIT 20', liderId),
    };
  }

  return { lideres, auditoresDisponiveis, emitir, emitirTodos, sincronizar, painel, doPedido };
}
