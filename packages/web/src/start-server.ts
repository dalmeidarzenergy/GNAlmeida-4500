// Production & dev entrypoint: resolve o caminho da BD SQLite como
// absoluto. Se houver um volume persistente montado (Fly.io), copia
// o data.db para lá no primeiro arranque e usa-o — assim os dados
// sobrevivem a redeploys.
import { existsSync, copyFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { migrateTerritoryMunicipalities } from "./api/database/migrate-territory-municipalities";

const bundledDb = `${import.meta.dirname}/data.db`;
const volumeDir = "/data";
const volumeDb = `${volumeDir}/data.db`;

let dbPath = bundledDb;
if (existsSync(volumeDir)) {
  // Volume persistente disponível — copiar seed se ainda não existir
  if (!existsSync(volumeDb)) {
    copyFileSync(bundledDb, volumeDb);
    console.log(`BD copiada para volume persistente: ${volumeDb}`);
  }
  process.env.DATABASE_URL = `file:${volumeDb}`;
  dbPath = volumeDb;
} else {
  // Ambiente local / dev — usar BD junto ao código
  process.env.DATABASE_URL = `file:${bundledDb}`;
}

// Migração de arranque idempotente. O `drizzle-kit push` (sem `--force`) falha
// silenciosamente a adicionar colunas NOT NULL novas — o watchdog engole o erro
// e o servidor arranca com código novo contra um schema antigo, quebrando quem
// faz `SELECT` dessas colunas. Garantimos aqui as colunas em falta, sem nunca
// apagar dados, para qualquer ambiente (WSL, Fly.io, dev).
if (existsSync(dbPath)) {
  const db = new Database(dbPath);
  try {
    const tables = db.query(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[];
    const has = (t: string) => tables.some((r) => r.name === t);
    const ensureColumn = (table: string, col: string, decl: string) => {
      if (!has(table)) return;
      const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === col)) {
        db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
        console.log(`[migração] coluna ${table}.${col} adicionada`);
      }
    };
    ensureColumn("sales", "ready", "integer NOT NULL DEFAULT 0");
    ensureColumn("sales", "alerts_disabled", "integer NOT NULL DEFAULT 0");
    // Propostas: origem (RES/NEG ou Medem) e cópia do PDF para a aba Propostas.
    ensureColumn("simulador_propostas", "source", "text NOT NULL DEFAULT 'res-neg'");
    ensureColumn("simulador_propostas", "pdf_base64", "text");
    ensureColumn("simulador_propostas", "pdf_name", "text");

    db.run(`CREATE TABLE IF NOT EXISTS territories (
      id TEXT PRIMARY KEY NOT NULL,
      location_key TEXT NOT NULL,
      district TEXT NOT NULL,
      municipality TEXT NOT NULL,
      parish TEXT NOT NULL,
      village TEXT NOT NULL DEFAULT '',
      last_sweep TEXT,
      contracts INTEGER NOT NULL DEFAULT 0
    )`);
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_territories_location ON territories(location_key)`);
    migrateTerritoryMunicipalities(db);

    db.run(`CREATE TABLE IF NOT EXISTS employee_documents (
      id TEXT PRIMARY KEY NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      content BLOB NOT NULL,
      created_at INTEGER NOT NULL
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_employee_documents_employee_date
      ON employee_documents(employee_id, created_at, id)`);

    // Frota: tabelas novas. `CREATE TABLE IF NOT EXISTS` e idempotente e deixa
    // as bases antigas (sem frota) a funcionar assim que o servidor arranca.
    db.run(`CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate TEXT NOT NULL,
      brand TEXT,
      model TEXT,
      year INTEGER,
      fuel TEXT,
      km INTEGER NOT NULL DEFAULT 0,
      employee_id INTEGER,
      status TEXT NOT NULL DEFAULT 'ativo',
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS fleet_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      number TEXT NOT NULL,
      pin TEXT,
      vehicle_id INTEGER,
      employee_id INTEGER,
      monthly_limit REAL NOT NULL DEFAULT 0,
      start_date TEXT,
      end_date TEXT,
      status TEXT NOT NULL DEFAULT 'ativo',
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS fleet_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER,
      card_id INTEGER,
      maintenance_id INTEGER,
      entry_id INTEGER,
      kind TEXT NOT NULL DEFAULT 'outro',
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      mime TEXT,
      expires_on TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    ensureColumn("fleet_documents", "maintenance_id", "integer");
    ensureColumn("fleet_documents", "entry_id", "integer");
    db.run(`CREATE TABLE IF NOT EXISTS vehicle_readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      recorded_on TEXT NOT NULL,
      km INTEGER NOT NULL,
      employee_id INTEGER,
      source TEXT NOT NULL DEFAULT 'manual',
      entry_id INTEGER,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    ensureColumn("vehicle_readings", "entry_id", "integer");
    db.run(`CREATE TABLE IF NOT EXISTS vehicle_maintenance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'revisao',
      status TEXT NOT NULL DEFAULT 'agendada',
      scheduled_on TEXT,
      done_on TEXT,
      km INTEGER,
      next_km INTEGER,
      next_on TEXT,
      workshop TEXT,
      cost REAL NOT NULL DEFAULT 0,
      paid_by TEXT,
      description TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    // Funcionario D2D Consulting: as vendas contam no Centro de Custos (por omissao, todos).
    ensureColumn("employees", "d2d_consulting", "integer NOT NULL DEFAULT 1");
    // Despesas da empresa lancadas a mao (Centro de Custos > Despesas Empresa).
    db.run(`CREATE TABLE IF NOT EXISTS company_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'outros',
      amount REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    // Definicoes da empresa (chave/valor): tabela comissional aplicada no Centro de Custos.
    db.run(`CREATE TABLE IF NOT EXISTS company_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT,
      updated_at INTEGER NOT NULL
    )`);
    // Tabela Empresa: a tabela comissional que paga a propria empresa (Centro de Custos).
    // Se ainda nao existir nenhuma, cria-se vazia — o utilizador preenche os escaloes
    // em Tabelas Comissionais > Tabela Empresa. Nunca mexe em tabelas existentes.
    if (has("commission_tables") && has("commission_rows")) {
      const empresa = db.query(`SELECT id FROM commission_tables WHERE "group" = 'empresa' LIMIT 1`).get() as { id: number } | null;
      if (!empresa) {
        const now = Math.floor(Date.now() / 1000);
        db.query(
          `INSERT INTO commission_tables (name, description, color, active, blocked_sales, "group", regime, is_base, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          "Tabela Empresa",
          "Tabela que paga a empresa: valoriza as vendas de todos os comerciais no Centro de Custos.",
          "#34d399",
          1,
          0,
          "empresa",
          "RES+BTN NEG",
          0,
          now,
        );
        const created = db.query(`SELECT last_insert_rowid() AS id`).get() as { id: number };
        const faixas: [number, number | null][] = [
          [0, 10],
          [11, 25],
          [26, null],
        ];
        faixas.forEach(([min, max], i) => {
          db.query(
            `INSERT INTO commission_rows (table_id, kind, min, max, commission, luz, gas, dd, fe, pel, position, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(created.id, "clients", min, max, null, null, null, null, null, null, i, now);
        });
        console.log("Tabela Empresa criada (vazia) para o Centro de Custos.");
      }
    }
    // Clientes a ser tratados (leads): fichas em tratamento que ainda nao sao
    // clientes. So quando sao avancadas nascem o cliente e a venda.
    db.run(`CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      nif TEXT,
      phone TEXT,
      email TEXT,
      service TEXT NOT NULL DEFAULT 'LUZ',
      details TEXT,
      stage TEXT NOT NULL DEFAULT 'nova',
      source TEXT,
      expected_close TEXT,
      owner_id INTEGER,
      converted_client_id INTEGER,
      converted_sale_id INTEGER,
      converted_at INTEGER,
      created_at INTEGER NOT NULL
    )`);
    // Reports feitos à venda enquanto a lead está em tratamento.
    db.run(`CREATE TABLE IF NOT EXISTS lead_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'atualizacao',
      stage TEXT,
      problem_type TEXT,
      note TEXT NOT NULL,
      follow_up TEXT,
      author_name TEXT,
      author_id TEXT,
      created_at INTEGER NOT NULL
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS lead_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      report_id INTEGER,
      kind TEXT NOT NULL DEFAULT 'outro',
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      mime TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
    // Bases criadas antes dos reports: acrescenta a coluna do report ao anexo.
    ensureColumn("lead_documents", "report_id", "integer");
    // Consumos dos cartoes frota (abastecimentos, carregamentos, portagens).
    db.run(`CREATE TABLE IF NOT EXISTS fuel_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER,
      vehicle_id INTEGER,
      employee_id INTEGER,
      spent_on TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'combustivel',
      liters REAL NOT NULL DEFAULT 0,
      price_per_l REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0,
      km INTEGER,
      station TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL
    )`);
  } finally {
    db.close();
  }
}

// Import dinâmico — só depois de DATABASE_URL estar definido
await import("./__server");
