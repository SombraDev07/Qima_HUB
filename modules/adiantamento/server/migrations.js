// Migrações do sistema Adiantamento (Postgres). Nunca altere uma já aplicada: crie a próxima versão.
const TABELAS = ['adiantamento_config', 'adiantamento_solicitacoes', 'adiantamento_historico'];

export default [
  {
    version: 1,
    async up(db) {
      await db.exec(`
        -- valores padrão (fixos, mas editáveis pelo RH em Central › Config; e por solicitação, pelo RH ou pelo líder)
        CREATE TABLE adiantamento_config (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
        INSERT INTO adiantamento_config (chave, valor) VALUES
          ('valor_diaria', '60'), ('lavanderia', '50'), ('telefonia', '25'), ('vale_alimentacao', '0');

        CREATE TABLE adiantamento_solicitacoes (
          id               SERIAL PRIMARY KEY,
          codigo           TEXT UNIQUE,
          banco_id         INTEGER NOT NULL REFERENCES contratacao_banco(id),
          anexo_id         INTEGER REFERENCES contratacao_anexos(id),
          auditor_id       INTEGER REFERENCES contratacao_banco(id),
          -- 'rh': 1ª solicitação, criada sozinha quando a pessoa é anexada numa vaga (Contratação)
          -- 'lider': 2ª em diante, criada pelo líder (ele mesmo aprova; o auditor só fica registrado)
          origem           TEXT NOT NULL CHECK (origem IN ('rh','lider')),
          criado_por       INTEGER,
          criado_por_nome  TEXT,
          inicio           DATE NOT NULL,
          fim              DATE NOT NULL,
          dias             NUMERIC(6,2) NOT NULL DEFAULT 0,
          valor_diaria     NUMERIC(10,2) NOT NULL DEFAULT 0,
          auxilio_diario   NUMERIC(10,2) NOT NULL DEFAULT 0,
          lavanderia       NUMERIC(10,2) NOT NULL DEFAULT 0,
          telefonia        NUMERIC(10,2) NOT NULL DEFAULT 0,
          vale_alimentacao NUMERIC(10,2) NOT NULL DEFAULT 0,
          status           TEXT NOT NULL DEFAULT 'em_aberto' CHECK (status IN ('em_aberto','aprovado','nao_aprovado')),
          motivo_recusa    TEXT,
          aprovado_por     INTEGER,
          aprovado_em      TIMESTAMPTZ,
          pago_em          TIMESTAMPTZ,
          pago_por         INTEGER,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX adiantamento_solic_banco  ON adiantamento_solicitacoes (banco_id);
        CREATE INDEX adiantamento_solic_status ON adiantamento_solicitacoes (status);
        CREATE INDEX adiantamento_solic_criado ON adiantamento_solicitacoes (criado_por);

        CREATE TABLE adiantamento_historico (
          id         SERIAL PRIMARY KEY,
          solic_id   INTEGER NOT NULL REFERENCES adiantamento_solicitacoes(id) ON DELETE CASCADE,
          user_id    INTEGER,
          user_nome  TEXT,
          acao       TEXT NOT NULL,
          detalhe    TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX adiantamento_hist_solic ON adiantamento_historico (solic_id);

        -- só o servidor do HUB lê e grava (a API pública do Supabase fica fechada)
        ${TABELAS.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n        ')}
      `);
    },
  },
  {
    // Remover o anexo na Contratação não pode travar porque o Adiantamento guarda uma referência a ele:
    // perde-se só o vínculo (a solicitação em si continua existindo, com seus valores e histórico).
    version: 2,
    async up(db) {
      await db.exec(`
        ALTER TABLE adiantamento_solicitacoes DROP CONSTRAINT adiantamento_solicitacoes_anexo_id_fkey;
        ALTER TABLE adiantamento_solicitacoes ADD CONSTRAINT adiantamento_solicitacoes_anexo_id_fkey
          FOREIGN KEY (anexo_id) REFERENCES contratacao_anexos(id) ON DELETE SET NULL;
      `);
    },
  },
];
