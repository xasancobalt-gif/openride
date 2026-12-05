#!/usr/bin/env node
/**
 * Database migration runner (safe to run repeatedly).
 *   npm run migrate
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const ROOT = process.env.OPENRIDE_ROOT || process.cwd();
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'openride.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);

const dir = path.join(ROOT, 'db', 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));

for (const file of files) {
  if (applied.has(file)) {
    console.log(`= ${file} (already applied)`);
    continue;
  }
  const sql = fs.readFileSync(path.join(dir, file), 'utf8');
  db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
  })();
  console.log(`+ ${file}`);
}
console.log(`\nDatabase ready at ${DB_PATH}`);
