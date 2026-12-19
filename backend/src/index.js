import 'dotenv/config';
import app from './app.js';
import { WebSocketServer } from 'ws';
import http from 'http';
import { handleAutoSave } from './websocket/autoSaveHandler.js';
import db from './db/database.js';
import { ensureProjectHistory } from './services/historyService.js';
import { isLocalHostHeader } from './middleware/localAction.js';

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
  // The Host check stops DNS rebinding (see requireLocalHost).
  verifyClient: ({ origin, req }) => (!origin || LOCAL_ORIGIN.test(origin)) && isLocalHostHeader(req.headers.host),
});
// A socket error (a malformed frame, a dropped connection) closes that socket;
// without a listener it would be thrown and stop the whole server.
wss.on('error', (error) => console.error('[ws server]', error.message));

wss.on('connection', (ws) => {
  ws.on('error', (error) => console.error('[ws]', error.message));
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

// A promise that fails with nobody waiting for it is logged, not fatal: one
// failed background task (a checkpoint, a sync) must not stop every save.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandled rejection]', reason instanceof Error ? reason.stack : reason);
});

// Give projects from before the history feature their history. This runs
// after the server answers: it costs a few Git calls per project, which with
// many projects delayed the app's start by seconds. Nothing depends on it
// being finished, because every history operation prepares its own project
// first. A broken repository is isolated to that project and retried on its
// next request.
async function prepareHistories() {
  const projects = db.prepare('SELECT id FROM projects').all();
  for (const project of projects) {
    try {
      await ensureProjectHistory(project.id);
    } catch (error) {
      console.error(`[history] Could not initialize ${project.id}:`, error.message);
    }
  }
}

async function start() {
  server.listen(PORT, HOST, () => {
    console.log(`Backend server listening on http://${HOST}:${PORT}`);
    console.log(`WebSocket auto-save active on ws://${HOST}:${PORT}/ws`);
    // Leave the first page load alone, then work through the projects.
    setTimeout(() => { prepareHistories(); }, 3000).unref();
  });
}

start().catch((error) => {
  console.error('TexOwl startup failed:', error);
  process.exitCode = 1;
});
