// Tabelas do núcleo (core) no Postgres. Cada sistema cria as suas próprias, com prefixo "<chave>_".
// Roda na partida do servidor (desenvolvimento) ou com "npm run migrate" (produção/Vercel).
import { pg } from './pg.js';

const TABELAS = ['users', 'sessions', 'modules', 'user_modules', 'outbox', 'settings', 'ai_uso', 'module_migrations', 'auth_limites', 'password_resets', 'audit_log', 'app_tokens', 'app_push', 'uso_periodos', 'atividade',
  'hierarquia_regionais', 'hierarquia_distritos', 'hierarquia_supervisores', 'hierarquia_lideres', 'hierarquia_auditores'];

const SQL = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (lower(email));

-- Sessões por cookie (saem quando o login passar para o Supabase Auth)
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
-- último uso de verdade (ms): a sessão do site cai depois de 2 h sem uso, além do teto de 12 h em expires_at
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ultimo_uso BIGINT;

-- Estado administrável de cada módulo (o resto vem do module.json)
CREATE TABLE IF NOT EXISTS modules (
  key        TEXT PRIMARY KEY,
  status     TEXT NOT NULL DEFAULT 'em_breve' CHECK (status IN ('ativo','em_breve')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled    BOOLEAN NOT NULL DEFAULT TRUE
);

-- Quem vê qual card e com qual papel
CREATE TABLE IF NOT EXISTS user_modules (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('solicitante','central','ambos','rtv','auditor')),
  PRIMARY KEY (user_id, module_key)
);
CREATE INDEX IF NOT EXISTS user_modules_mod ON user_modules (module_key, role);

-- Caixa de saída de e-mails (todos os módulos)
CREATE TABLE IF NOT EXISTS outbox (
  id          SERIAL PRIMARY KEY,
  module_key  TEXT NOT NULL,
  to_email    TEXT NOT NULL,
  subject     TEXT NOT NULL,
  html        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pendente',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_status ON outbox (status, id);

-- Configurações gerais do HUB (ex.: 'ia' = JSON da leitura por IA)
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

-- Registro de cada leitura feita pela IA (uso e falhas por sistema)
CREATE TABLE IF NOT EXISTS ai_uso (
  id         SERIAL PRIMARY KEY,
  module_key TEXT,
  provedor   TEXT,
  ok         BOOLEAN NOT NULL,
  ms         INTEGER,
  erro       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_uso_data ON ai_uso (created_at);

-- Bloqueio de tentativas de login / recuperação (vale em todas as instâncias do servidor)
CREATE TABLE IF NOT EXISTS auth_limites (
  chave         TEXT PRIMARY KEY,
  falhas        INTEGER NOT NULL DEFAULT 0,
  janela_inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  bloqueado_ate TIMESTAMPTZ
);

-- Links de redefinição de senha (só o hash do token fica guardado; vale uma vez)
CREATE TABLE IF NOT EXISTS password_resets (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  criado_por INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets (user_id);

-- Login do app de celular: o token fica só como hash; vale 30 dias a partir do último uso
CREATE TABLE IF NOT EXISTS app_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  dispositivo TEXT,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_em   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS app_tokens_user ON app_tokens (user_id);
-- 'app' = app de celular (lado Solicitante) · 'qima' = extensão do QIMA One (só a fila de importação do Solicitações)
ALTER TABLE app_tokens ADD COLUMN IF NOT EXISTS escopo TEXT NOT NULL DEFAULT 'app';

-- Endereço de notificação (push) de cada aparelho logado no app; some junto com o login do aparelho
CREATE TABLE IF NOT EXISTS app_push (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id   INTEGER NOT NULL UNIQUE REFERENCES app_tokens(id) ON DELETE CASCADE,
  push_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_push_user ON app_push (user_id);

-- Trilha de auditoria: logins bloqueados, trocas de senha, mudanças de contas e perfis
CREATE TABLE IF NOT EXISTS audit_log (
  id            SERIAL PRIMARY KEY,
  usuario_id    INTEGER,
  usuario_email TEXT,
  acao          TEXT NOT NULL,
  detalhe       TEXT,
  ip            TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_data ON audit_log (created_at);

-- Presença e tempo de uso: um bloco por período contínuo de uso (veja lib/atividade.js). Apagado após o prazo de retenção.
CREATE TABLE IF NOT EXISTS uso_periodos (
  id        SERIAL PRIMARY KEY,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origem    TEXT NOT NULL,                 -- site | app
  modulo    TEXT NOT NULL,                 -- chave do sistema, ou 'hub' (início, conta, administração)
  inicio    TIMESTAMPTZ NOT NULL DEFAULT now(),
  fim       TIMESTAMPTZ NOT NULL DEFAULT now(),
  encerrado BOOLEAN NOT NULL DEFAULT FALSE -- saiu da conta
);
CREATE INDEX IF NOT EXISTS uso_periodos_pessoa ON uso_periodos (user_id, fim DESC);
CREATE INDEX IF NOT EXISTS uso_periodos_fim ON uso_periodos (fim);

-- O que cada pessoa fez: uma linha por alteração que deu certo. Sem corpo de requisição, texto digitado, token ou IP.
-- Sem chave estrangeira: a linha continua (até o prazo) mesmo que a conta ou o item sejam excluídos.
CREATE TABLE IF NOT EXISTS atividade (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL,
  usuario_email TEXT,
  origem        TEXT NOT NULL,             -- site | app | extensao
  modulo        TEXT NOT NULL,
  acao          TEXT NOT NULL,             -- método e rota, sem os valores (ex.: POST /central/notas/:id/ok)
  alvo          TEXT,                      -- código ou número do item
  vezes         INTEGER NOT NULL DEFAULT 1,
  inicio        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS atividade_pessoa ON atividade (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS atividade_data ON atividade (created_at);

-- Controle de versão do banco de cada módulo já migrado para o Postgres
CREATE TABLE IF NOT EXISTS module_migrations (
  module_key TEXT NOT NULL,
  version    INTEGER NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (module_key, version)
);

-- Hierarquia organizacional (Administração › Hierarquia): Regional (fixo: BCERO, BPRSC, BRSSO) > Distrito
-- (a cidade — Maringá, Londrina etc., aqui já é um nível de verdade, não só referência) e, em paralelo, a
-- cadeia Supervisor > Líder > Auditor, vinculada ao Distrito, usada para restringir quem um Líder pode
-- escolher como auditor (a pessoa de campo) em outros sistemas (Adiantamento, Viagem, "motorista" em Frotas,
-- "colaborador" em Equipamentos). Nome com prefixo "hierarquia_" para não confundir com "horas_distritos" do
-- sistema Horas/Auditoria (planejamento de horas por distrito, outro conceito, nada a ver com esta hierarquia).
-- Todas as tabelas da hierarquia (e a migração da forma antiga, Distrito > Regional, para esta) são feitas em
-- migrarHierarquia(), abaixo: a reestruturação de um banco já existente precisa rodar numa ordem própria,
-- antes de criar hierarquia_supervisores (que agora referencia o Distrito, não mais um contêiner de topo).
`;

// Regional (topo, fixo: BCERO/BPRSC/BRSSO) > Distrito (a cidade, nível funcional) > Supervisor > Líder > Auditor.
// Bancos antigos tinham o nível trocado: um contêiner "hierarquia_distritos" no topo, "hierarquia_regionais"
// no meio e "hierarquia_cidades" como simples referência (sem Supervisor/Líder vinculados). Antes de criar as
// tabelas no formato novo, se detectar esse formato antigo: apaga os vínculos de Supervisor/Líder/Auditor que
// apontavam pro contêiner de topo (não tem como saber pra qual Distrito/cidade cada um deveria ir — quem usa
// re-anexa pela tela, agora no Distrito certo), descarta o contêiner de topo e promove as antigas "cidades" a
// Distrito de verdade.
async function migrarHierarquia() {
  await pg.exec(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'hierarquia_regionais' AND column_name = 'distrito_id') THEN
      DELETE FROM hierarquia_supervisores;
      ALTER TABLE hierarquia_supervisores DROP CONSTRAINT IF EXISTS hierarquia_supervisores_distrito_id_fkey;
      ALTER TABLE hierarquia_regionais DROP CONSTRAINT IF EXISTS hierarquia_regionais_distrito_id_fkey;
      ALTER TABLE hierarquia_regionais DROP COLUMN distrito_id;
      DROP TABLE IF EXISTS hierarquia_distritos;
      ALTER TABLE hierarquia_cidades RENAME TO hierarquia_distritos;
      ALTER TABLE hierarquia_distritos RENAME COLUMN cidade TO nome;
      DROP INDEX IF EXISTS hierarquia_cidades_regional;
      ALTER TABLE hierarquia_supervisores ADD CONSTRAINT hierarquia_supervisores_distrito_id_fkey
        FOREIGN KEY (distrito_id) REFERENCES hierarquia_distritos(id) ON DELETE CASCADE;
    END IF;
  END $$;`);

  await pg.exec(`
    CREATE TABLE IF NOT EXISTS hierarquia_regionais (id SERIAL PRIMARY KEY, nome TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS hierarquia_regionais_nome ON hierarquia_regionais (lower(nome));

    CREATE TABLE IF NOT EXISTS hierarquia_distritos (
      id          SERIAL PRIMARY KEY,
      regional_id INTEGER NOT NULL REFERENCES hierarquia_regionais(id) ON DELETE CASCADE,
      nome        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS hierarquia_distritos_regional ON hierarquia_distritos (regional_id);

    -- Supervisor e Líder são sempre contas de login. Uma mesma pessoa pode ser supervisor(a) em mais de um
    -- distrito, e líder sob mais de um supervisor (ex.: um líder que atende dois distritos) — por isso o único
    -- índice é no par distrito+pessoa (supervisor) ou supervisor+pessoa (líder), não na pessoa sozinha. O que
    -- não pode é repetir a MESMA pessoa duas vezes no MESMO distrito/supervisor, nem ser supervisor e líder ao
    -- mesmo tempo (ver checagem em adminHierarquia.js).
    CREATE TABLE IF NOT EXISTS hierarquia_supervisores (
      id          SERIAL PRIMARY KEY,
      distrito_id INTEGER NOT NULL REFERENCES hierarquia_distritos(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS hierarquia_supervisores_distrito_user ON hierarquia_supervisores (distrito_id, user_id);

    CREATE TABLE IF NOT EXISTS hierarquia_lideres (
      id            SERIAL PRIMARY KEY,
      supervisor_id INTEGER NOT NULL REFERENCES hierarquia_supervisores(id) ON DELETE CASCADE,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS hierarquia_lideres_supervisor ON hierarquia_lideres (supervisor_id);
    CREATE UNIQUE INDEX IF NOT EXISTS hierarquia_lideres_supervisor_user ON hierarquia_lideres (supervisor_id, user_id);

    -- Auditor = pessoa do banco de pessoas da Contratação (contratacao_banco), com ou sem login próprio.
    -- Sem FK para contratacao_banco: o núcleo migra antes dos módulos (contratacao ainda não existe nesse
    -- momento numa base nova); o banco_id é validado na Administração, na hora de gravar o vínculo. Um mesmo
    -- auditor pode ter mais de um líder (por isso o único índice é no par líder+auditor, não no auditor só).
    CREATE TABLE IF NOT EXISTS hierarquia_auditores (
      id       SERIAL PRIMARY KEY,
      lider_id INTEGER NOT NULL REFERENCES hierarquia_lideres(id) ON DELETE CASCADE,
      banco_id INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS hierarquia_auditores_lider_banco ON hierarquia_auditores (lider_id, banco_id);
    CREATE INDEX IF NOT EXISTS hierarquia_auditores_banco ON hierarquia_auditores (banco_id);
  `);

  // Bancos criados antes de permitir supervisor/líder em mais de um distrito/supervisor: tira a restrição
  // antiga (uma pessoa só podia ter um vínculo em todo o HUB) e deixa só o índice composto acima.
  await pg.exec(`ALTER TABLE hierarquia_supervisores DROP CONSTRAINT IF EXISTS hierarquia_supervisores_user_id_key;`);
  await pg.exec(`ALTER TABLE hierarquia_lideres DROP CONSTRAINT IF EXISTS hierarquia_lideres_user_id_key;`);
}

export async function migrarNucleo() {
  await pg.exec(SQL);
  await migrarHierarquia();
  // Bucket PRIVADO dos arquivos (só existe no Supabase; no Postgres local a pasta "storage" não existe e isto é ignorado).
  // Sem políticas no storage.objects: só o servidor, com a chave secreta, lê e grava.
  try {
    await pg.run(`INSERT INTO storage.buckets (id, name, public, file_size_limit) VALUES (?, ?, FALSE, 20971520) ON CONFLICT (id) DO NOTHING`,
      process.env.QIMA_BUCKET || 'qima-arquivos', process.env.QIMA_BUCKET || 'qima-arquivos');
  } catch { /* sem Supabase Storage neste banco */ }
  // Bancos criados antes do perfil RTV: amplia a regra dos perfis aceitos (só mexe se ainda não tiver o RTV).
  await pg.exec(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_modules_role_check' AND pg_get_constraintdef(oid) NOT LIKE '%rtv%') THEN
      ALTER TABLE user_modules DROP CONSTRAINT user_modules_role_check;
      ALTER TABLE user_modules ADD CONSTRAINT user_modules_role_check CHECK (role IN ('solicitante','central','ambos','rtv'));
    END IF;
  END $$;`);
  // Idem para o perfil Auditor (check-in semanal de veículo/equipamento no app).
  await pg.exec(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_modules_role_check' AND pg_get_constraintdef(oid) NOT LIKE '%auditor%') THEN
      ALTER TABLE user_modules DROP CONSTRAINT user_modules_role_check;
      ALTER TABLE user_modules ADD CONSTRAINT user_modules_role_check CHECK (role IN ('solicitante','central','ambos','rtv','auditor'));
    END IF;
  END $$;`);
  // No Supabase as tabelas ficam visíveis pela API pública dele. Com RLS ligado e nenhuma
  // política, só o servidor do HUB (dono das tabelas) consegue ler e gravar.
  await pg.exec(TABELAS.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n'));
}

