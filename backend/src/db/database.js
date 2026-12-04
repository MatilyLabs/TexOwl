import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dataDir, registerProjectLocation } from '../config/paths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = process.env.DB_PATH || path.join(dataDir, 'database.sqlite');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

// WAL mode for better concurrency; enforce FK integrity
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Auto-initialize schema (idempotent — all CREATE IF NOT EXISTS)
const schemaPath = path.join(__dirname, 'schema.sql');
const schema = fs.readFileSync(schemaPath, 'utf8');
db.exec(schema);

// Legacy DB migration: add columns that predate the current schema
try {
  const cols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!cols.includes('user_id')) {
    db.exec('ALTER TABLE projects ADD COLUMN user_id TEXT REFERENCES users(id)');
  }
  // Folder chosen by the user for the project's files (NULL: TexOwl's own
  // projects folder).
  if (!cols.includes('location')) {
    db.exec('ALTER TABLE projects ADD COLUMN location TEXT');
  }
} catch (e) {
  console.error('[DB Migration Error]:', e.message);
}

for (const row of db.prepare('SELECT id, location FROM projects WHERE location IS NOT NULL').all()) {
  registerProjectLocation(row.id, row.location);
}

export default db;
