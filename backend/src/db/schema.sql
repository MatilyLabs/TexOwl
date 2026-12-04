-- Kept minimal for future multi-user support; unused in local single-user mode.
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'user',
    project_limit INTEGER DEFAULT 10,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    main_file TEXT DEFAULT 'main.tex',
    compiler TEXT DEFAULT 'pdflatex',
    tags TEXT DEFAULT '[]',
    user_id TEXT REFERENCES users(id),
    is_archived INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    path TEXT NOT NULL,
    type TEXT NOT NULL,
    size_bytes INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id);

CREATE TABLE IF NOT EXISTS compile_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT REFERENCES projects(id),
    status TEXT,
    duration_ms INTEGER,
    log_excerpt TEXT,
    compiled_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- App-wide key/value settings (cloud sync folder, sync defaults)
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Cloud folder sync, one row per project that has been synced or toggled.
-- manifest: JSON {relPath: {hash, size, mtimeMs}} of the folder copy as
-- TexOwl last wrote it, so changes made outside TexOwl can be told apart.
CREATE TABLE IF NOT EXISTS project_sync (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    enabled INTEGER,
    folder TEXT,
    manifest TEXT DEFAULT '{}',
    outputs TEXT DEFAULT '[]',
    history_head TEXT,
    last_synced_at DATETIME,
    last_error TEXT
);
