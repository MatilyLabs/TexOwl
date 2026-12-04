import 'dotenv/config';
import app from './app.js';
import { WebSocketServer } from 'ws';
import http from 'http';
import { handleAutoSave } from './websocket/autoSaveHandler.js';
import db from './db/database.js';
import { ensureProjectHistory } from './services/historyService.js';

const PORT = process.env.PORT || 3001;
// Local-first app: bind loopback only unless explicitly overridden
// (HOST=0.0.0.0 for LAN/self-hosted use).
const HOST = process.env.HOST || '127.0.0.1';

const server = http.createServer(app);

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

// WebSockets are exempt from CORS, so a hostile web page could open one —
// reject any browser connection whose Origin isn't local. Non-browser
// clients (no Origin header) are fine: they're the local user anyway.
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ origin }) => !origin || LOCAL_ORIGIN.test(origin),
});

wss.on('connection', (ws) => {
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      if (data.type === 'save') {
        handleAutoSave(data, ws);
      }
    } catch (err) {
      console.error('WS Payload Error:', err);
    }
  });
});

async function start() {
  // Migrate pre-history projects lazily but before accepting edits. A broken
  // repository is isolated to that project and retried on its next request.
  const projects = db.prepare('SELECT id FROM projects').all();
  for (const project of projects) {
    try {
      await ensureProjectHistory(project.id);
    } catch (error) {
      console.error(`[history] Could not initialize ${project.id}:`, error.message);
    }
  }

  server.listen(PORT, HOST, () => {
    console.log(`Backend server listening on http://${HOST}:${PORT}`);
    console.log(`WebSocket auto-save active on ws://${HOST}:${PORT}/ws`);
  });
}

start().catch((error) => {
  console.error('TexOwl startup failed:', error);
  process.exitCode = 1;
});
