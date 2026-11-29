// Migrações do sistema Solicitações (Postgres). Nunca altere uma já aplicada — crie a próxima versão.
// A versão 1 era a do SQLite; a 2 recria as tabelas no Postgres.
const TABELAS = ['solicitacoes_projetos', 'solicitacoes_pedidos', 'solicitacoes_linhas', 'solicitacoes_arquivos', 'solicitacoes_mensagens'];

export default [
  {
    version: 2,
    async up(db) {
      await db.exec(`
        CREATE TABLE solicitacoes_projetos (id SERIAL PRIMARY KEY, nome TEXT NOT NULL, ativo BOOLEAN NOT NULL DEFAULT TRUE);
        CREATE UNIQUE INDEX solicitacoes_projetos_nome ON solicitacoes_projetos (lower(nome));
        INSERT INTO solicitacoes_projetos (nome) VALUES ('Harvest 2027');

        CREATE TABLE solicitacoes_pedidos (
          id               SERIAL PRIMARY KEY,
          codigo           TEXT UNIQUE,
          solicitante_id   INTEGER NOT NULL,
          solicitante_nome TEXT NOT NULL,
          solicitante_email TEXT,
          projeto          TEXT NOT NULL,
          tipo             TEXT NOT NULL,   -- exclusao | insercao | acumulado
          subtipo          TEXT,            -- insercao | correcao (só acumulado)
          status           TEXT NOT NULL DEFAULT 'pendente', -- pendente|analise|correcao|feito|cancelado
          cod_visita       TEXT,
          id_carga         TEXT,
          motivo           TEXT,
          titulo           TEXT,
          descricao        TEXT,
          data_inicial     DATE,
          data_final       DATE,
          obs_central      TEXT,
          responsavel_id   INTEGER,         -- quem da central pegou o pedido
          responsavel_nome TEXT,
          concluido_at     TIMESTAMPTZ,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX solicitacoes_pedidos_sol ON solicitacoes_pedidos (solicitante_id, status);
        CREATE INDEX solicitacoes_pedidos_status ON solicitacoes_pedidos (status, updated_at);
        CREATE INDEX solicitacoes_pedidos_criado ON solicitacoes_pedidos (created_at);

        -- Linhas do Acumulado · Correção (uma por visita)
        CREATE TABLE solicitacoes_linhas (
          id          SERIAL PRIMARY KEY,
          pedido_id   INTEGER NOT NULL REFERENCES solicitacoes_pedidos(id) ON DELETE CASCADE,
          ordem       INTEGER NOT NULL,
          cod_visita  TEXT NOT NULL,
          documento   TEXT,               -- CPF/CNPJ só com dígitos
          data        DATE,
          negativa    INTEGER NOT NULL DEFAULT 0,
          declarada   INTEGER NOT NULL DEFAULT 0,
          positiva    INTEGER NOT NULL DEFAULT 0,
          participante INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX solicitacoes_linhas_ped ON solicitacoes_linhas (pedido_id, ordem);

        -- Planilhas anexadas (sobem antes do pedido e são ligadas a ele ao enviar)
        CREATE TABLE solicitacoes_arquivos (
          id          SERIAL PRIMARY KEY,
          pedido_id   INTEGER REFERENCES solicitacoes_pedidos(id),
          dono_id     INTEGER NOT NULL,
          nome        TEXT NOT NULL,
          arquivo     TEXT NOT NULL,
          mime        TEXT,
          tamanho     INTEGER,
          ativo       BOOLEAN NOT NULL DEFAULT TRUE, -- false = substituído por outra planilha
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX solicitacoes_arquivos_ped ON solicitacoes_arquivos (pedido_id);

        -- Conversa entre solicitante e central (e avisos automáticos)
        CREATE TABLE solicitacoes_mensagens (
          id          SERIAL PRIMARY KEY,
          pedido_id   INTEGER NOT NULL REFERENCES solicitacoes_pedidos(id) ON DELETE CASCADE,
          papel       TEXT NOT NULL,      -- solicitante | central | sistema
          autor_id    INTEGER,
          autor_nome  TEXT,
          texto       TEXT NOT NULL,
          lida        BOOLEAN NOT NULL DEFAULT FALSE,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX solicitacoes_mensagens_ped ON solicitacoes_mensagens (pedido_id, papel, lida);

        -- Só o servidor do HUB lê e grava (a API pública do Supabase fica fechada)
        ${TABELAS.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n        ')}
      `);
    },
  },
  {
    // Acumulado · Inserção → fila de importação no QIMA One (a planilha é conferida e vira CSV no envio)
    version: 3,
    async up(db) {
      await db.exec(`
        ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS qima_status TEXT;   -- aguardando | importado (NULL = não vai para o QIMA One)
        ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS qima_linhas INTEGER; -- linhas de dados da planilha
        ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS qima_at TIMESTAMPTZ; -- quando foi importado
        ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS qima_por TEXT;       -- quem importou
        CREATE INDEX IF NOT EXISTS solicitacoes_pedidos_qima ON solicitacoes_pedidos (qima_status) WHERE qima_status IS NOT NULL;
      `);
    },
  },
  {
    // Relatório da importação (enviado pela extensão do QIMA One): contagens, linhas rejeitadas, sequência e saltos
    version: 4,
    async up(db) {
      await db.exec('ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS qima_relatorio JSONB;');
    },
  },
  {
    // Base de acumulados (exportação do QIMA One que a Central sobe) para conferir a Inserção do solicitante,
    // e a justificativa que o solicitante escreve quando envia valor menor que o acumulado anterior.
    version: 5,
    async up(db) {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS solicitacoes_acum_base (
          doc         TEXT NOT NULL,           -- CNPJ/CPF só dígitos
          cidade_n    TEXT NOT NULL,           -- cidade normalizada (sem acento, minúscula): parte da chave do PDR
          cidade      TEXT NOT NULL,
          nome        TEXT,
          data        DATE NOT NULL,
          status      TEXT,
          positive    NUMERIC(16,2) NOT NULL,
          declared    NUMERIC(16,2) NOT NULL,
          negative    NUMERIC(16,2) NOT NULL,
          participant NUMERIC(16,2) NOT NULL,
          PRIMARY KEY (doc, cidade_n, data)
        );
        CREATE TABLE IF NOT EXISTS solicitacoes_acum_cargas (
          id         SERIAL PRIMARY KEY,
          arquivo    TEXT,
          linhas     INTEGER NOT NULL,
          pdrs       INTEGER NOT NULL,
          ignoradas  INTEGER NOT NULL DEFAULT 0,
          por_id     INTEGER,
          por_nome   TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE solicitacoes_acum_base ENABLE ROW LEVEL SECURITY;
        ALTER TABLE solicitacoes_acum_cargas ENABLE ROW LEVEL SECURITY;
        ALTER TABLE solicitacoes_pedidos ADD COLUMN IF NOT EXISTS justificativa TEXT;
      `);
    },
  },
];
