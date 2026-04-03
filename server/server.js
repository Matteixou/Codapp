import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { readdir, stat } from 'fs/promises';
import { Orchestrator } from '../core/orchestrator.js';
import { resolveApiKey } from '../core/configManager.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = join(__dirname, '..', 'frontend');

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.json());
app.use(express.static(FRONTEND_DIR));

// Broadcast to all connected WebSocket clients
function broadcast(wss, data) {
  const msg = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

// Lazy-init orchestrator per project root
const orchestrators = new Map();

async function getOrchestrator(projectRoot, options = {}) {
  const key = projectRoot + JSON.stringify(options);
  if (!orchestrators.has(key)) {
    const orch = new Orchestrator(projectRoot, options);
    await orch.init();
    orchestrators.set(key, orch);
  }
  return orchestrators.get(key);
}

// POST /api/command — run a Codapp command
app.post('/api/command', async (req, res) => {
  const { command, args = [], options = {}, projectRoot } = req.body;

  if (!command) {
    return res.status(400).json({ error: 'command is required' });
  }

  const root = projectRoot ? resolve(projectRoot) : process.cwd();

  // Notify WS clients that we started
  broadcast(wss, { type: 'thinking', command, args });

  try {
    const apiKey = await resolveApiKey();
    if (apiKey) process.env.MISTRAL_API_KEY = apiKey;

    const orch = await getOrchestrator(root, { autoConfirm: true });
    const result = await orch.handleCommand(command, args, options);

    broadcast(wss, { type: 'done', command, result });
    res.json({ ok: true, result });
  } catch (err) {
    broadcast(wss, { type: 'error', command, error: err.message });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/status — project info
app.get('/api/status', async (req, res) => {
  const root = req.query.root ? resolve(req.query.root) : process.cwd();

  try {
    const apiKey = await resolveApiKey();
    const orch = await getOrchestrator(root, { autoConfirm: true });
    const memCtx = orch.memory.buildContext();

    res.json({
      ok: true,
      projectRoot: root,
      hasApiKey: !!apiKey,
      agents: Object.keys(orch.agents),
      memory: {
        shortTermCount: memCtx.shortTermCount,
        longTermCount: memCtx.longTermCount,
        hasIndex: !!orch.memory.fileIndex,
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/files — directory tree (max 2 levels)
app.get('/api/files', async (req, res) => {
  const root = req.query.root ? resolve(req.query.root) : process.cwd();
  const IGNORE = new Set(['.git', 'node_modules', '.codapp', 'logs', 'dist', '.next']);

  async function buildTree(dir, depth = 0) {
    if (depth > 2) return [];
    let entries;
    try {
      entries = await readdir(dir);
    } catch {
      return [];
    }
    const nodes = [];
    for (const name of entries) {
      if (IGNORE.has(name) || name.startsWith('.')) continue;
      const full = join(dir, name);
      let s;
      try { s = await stat(full); } catch { continue; }
      if (s.isDirectory()) {
        nodes.push({ name, type: 'dir', children: await buildTree(full, depth + 1) });
      } else {
        nodes.push({ name, type: 'file', size: s.size });
      }
    }
    return nodes;
  }

  try {
    const tree = await buildTree(root);
    res.json({ ok: true, root, tree });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/memory — current memory context
app.get('/api/memory', async (req, res) => {
  const root = req.query.root ? resolve(req.query.root) : process.cwd();
  try {
    const orch = await getOrchestrator(root, { autoConfirm: true });
    const ctx = orch.memory.buildContext();
    res.json({ ok: true, context: ctx });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// WebSocket connection
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'connected', message: 'Codapp Web ready' }));
});

// Serve SPA for any unmatched route
app.get('*', (req, res) => {
  res.sendFile(join(FRONTEND_DIR, 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Codapp Web running at http://localhost:${PORT}`);
});
