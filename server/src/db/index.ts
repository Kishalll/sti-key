import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";

const storageDir = path.resolve(process.cwd(), "../storage");
if (!fs.existsSync(storageDir)) {
  fs.mkdirSync(storageDir, { recursive: true });
}

const isTest = process.env.NODE_ENV === "test";
const dbFileName = isTest ? "test-stickers.db" : "stickers.db";
const dbPath = path.join(storageDir, dbFileName);

export const db = new DatabaseSync(dbPath);

db.exec("PRAGMA journal_mode = WAL;");

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stickers (
      id TEXT PRIMARY KEY,
      tag TEXT NOT NULL,
      file_path TEXT NOT NULL,
      is_animated INTEGER NOT NULL,
      file_size INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stickers_tag ON stickers(tag);

    -- What WhatsApp tells us about chats, kept across restarts so the extension can resolve them
    CREATE TABLE IF NOT EXISTS chats (
      jid TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS message_chats (
      msg_id TEXT PRIMARY KEY,
      jid TEXT NOT NULL,
      seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_message_chats_seen ON message_chats(seen_at);
  `);

  // Full message (BufferJSON) so replies can quote it, added after the table first shipped
  const columns = db.prepare("PRAGMA table_info(message_chats)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "message")) {
    db.exec("ALTER TABLE message_chats ADD COLUMN message TEXT");
  }
}
