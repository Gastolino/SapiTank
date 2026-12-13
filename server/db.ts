/**
 * The server's store: one SQLite file, through Node's built-in driver, so the
 * server needs no native modules. Everything an owner has lives here: their
 * account, their sessions, their tank, their subscription, the services they
 * linked and, later, the fish's private mind. The mind's tables are never sent
 * to a browser.
 */
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  tester INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT UNIQUE,
  sub_status TEXT,
  sub_until INTEGER,
  api_key_sealed TEXT
);
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS login_tokens_email ON login_tokens (email, created_at);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tanks (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  version INTEGER NOT NULL,
  saved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  data_sealed TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, service)
);
CREATE TABLE IF NOT EXISTS link_pending (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  data_sealed TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT,
  name TEXT NOT NULL,
  backed_up INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys (user_id);
CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
);
CREATE TABLE IF NOT EXISTS challenges (
  id_hash TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mind_calls (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
`;

export type Db = DatabaseSync;

/** Columns added after the first release, added to an older database when it is opened. */
const ADDED: [table: string, column: string, type: string][] = [
  ['users', 'api_key_hint', 'TEXT'],
  ['users', 'api_key_checked_at', 'INTEGER'],
  ['users', 'api_key_ok', 'INTEGER'],
  ['login_tokens', 'next', 'TEXT'],
  // A session from before passkeys counts as one that has only followed an email link, so its owner makes a passkey.
  ['sessions', 'level', 'INTEGER NOT NULL DEFAULT 1'],
  ['sessions', 'verified_at', 'INTEGER'],
  // The subscription bought in the iPhone app: the original transaction Apple names it by, and until when it is paid.
  ['users', 'appstore_original_tx', 'TEXT'],
  ['users', 'appstore_until', 'INTEGER'],
];

export const openDb = (path: string): Db => {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  for (const [table, column, type] of ADDED) {
    const has = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  return db;
};

export interface UserRow {
  id: string;
  email: string;
  created_at: number;
  tester: number;
  stripe_customer: string | null;
  sub_status: string | null;
  sub_until: number | null;
  api_key_sealed: string | null;
  /** The key's last four characters, to show which key is saved. */
  api_key_hint: string | null;
  api_key_checked_at: number | null;
  /** Whether Anthropic accepted the key when it was last checked: 1, 0, or null before any check. */
  api_key_ok: number | null;
  /** The App Store subscription's original transaction id, and until when it is paid. */
  appstore_original_tx: string | null;
  appstore_until: number | null;
}
