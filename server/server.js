import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { readdir, stat } from 'fs/promises';
import { Orchestrator } from '../core/orchestrator.js';
import { AgentLoop } from '../core/agentLoop.js';
import { resolveApiKey, loadDotEnv } from '../core/configManager.js';
import { isOllama } from '../core/modelProfiles.js';
import { register, login, logout, authMiddleware, countUsers } from './auth.js';

// Charger le .env dès le démarrage (avant tout appel LLM)
loadDotEnv(process.cwd());

const __dirname = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = join(__dirname, '..', 'frontend');

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.json());

// ── Routes d'authentification (publiques, avant tout middleware) ──
// POST /auth/register
app.post('/auth/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'Champs requis : username, password' });
  }
  const result = await register(username, password);
  res.status(result.ok ? 200 : 400).json(result);
});

// POST /auth/login
app.post('/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'Champs requis : username, password' });
  }
  const result = await login(username, password);
  res.status(result.ok ? 200 : 401).json(result);
});

// POST /auth/logout
app.post('/auth/logout', async (req, res) => {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (token) await logout(token);
  res.json({ ok: true });
});

// GET /auth/status — savoir si au moins un compte existe (premier lancement)
app.get('/auth/status', async (_req, res) => {
  const count = await countUsers();
  res.json({ ok: true, hasUsers: count > 0 });
});

// Fichiers statiques publics (login.html, register.html, css/auth.css, js/auth.js)
app.use(express.static(FRONTEND_DIR));

// ── Protéger toutes les routes /api/* avec le middleware auth ──
app.use('/api', authMiddleware());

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
    const apiKey = await resolveApiKey(root);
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

// GET /api/models — liste les modèles disponibles (Ollama ou modèles Mistral connus)
app.get('/api/models', async (req, res) => {
  const baseUrl = process.env.CODAPP_BASE_URL || 'https://api.mistral.ai/v1';

  if (isOllama(baseUrl)) {
    // Interroger l'API Ollama locale
    try {
      const r = await fetch('http://localhost:11434/api/tags');
      if (!r.ok) throw new Error('Ollama non accessible');
      const data = await r.json();
      const models = (data.models || []).map(m => ({
        id:   m.name,
        name: m.name,
        size: m.size ? Math.round(m.size / 1e9 * 10) / 10 + ' Go' : '?',
        local: true,
      }));
      return res.json({ ok: true, provider: 'ollama', models });
    } catch {
      return res.json({ ok: true, provider: 'ollama', models: [], error: 'Ollama non démarré — lance : ollama serve' });
    }
  }

  // Modèles Mistral connus
  const mistralModels = [
    { id: 'mistral-small-latest',  name: 'Mistral Small (rapide)',    local: false },
    { id: 'mistral-medium-latest', name: 'Mistral Medium (équilibré)', local: false },
    { id: 'codestral-latest',      name: 'Codestral (code)',           local: false },
    { id: 'mistral-large-latest',  name: 'Mistral Large (puissant)',   local: false },
  ];
  res.json({ ok: true, provider: 'mistral', models: mistralModels });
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

// POST /api/stream — streaming LLM via SSE (pas de tool calling, réponse rapide)
app.post('/api/stream', async (req, res) => {
  const { messages, projectRoot } = req.body;
  if (!messages?.length) return res.status(400).json({ error: 'messages requis' });

  const root = projectRoot ? resolve(projectRoot) : process.cwd();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const apiKey = await resolveApiKey(root);
    if (apiKey) process.env.MISTRAL_API_KEY = apiKey;

    const orch = await getOrchestrator(root, { autoConfirm: true });

    for await (const token of orch.llm.stream(messages)) {
      res.write(`data: ${JSON.stringify({ delta: token })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  } catch (err) {
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
  } finally {
    res.end();
  }
});

// POST /api/agent — boucle agentique ReAct, steps via WebSocket
app.post('/api/agent', async (req, res) => {
  const { request, projectRoot } = req.body;
  if (!request) return res.status(400).json({ error: 'request requis' });

  const root = projectRoot ? resolve(projectRoot) : process.cwd();
  const taskId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Réponse immédiate avec le taskId
  res.json({ ok: true, taskId });

  // Exécution asynchrone avec events WS
  (async () => {
    try {
      const apiKey = await resolveApiKey(root);
      if (apiKey) process.env.MISTRAL_API_KEY = apiKey;

      const orch = await getOrchestrator(root, { autoConfirm: true });
      const loop = new AgentLoop(orch.llm, orch.tools);

      broadcast(wss, { type: 'agent_start', taskId, request });

      const onStep = (step) => {
        broadcast(wss, { type: 'agent_step', taskId, ...step });
      };

      const result = await loop.run(request, onStep);

      broadcast(wss, {
        type: 'agent_done',
        taskId,
        answer: result.answer,
        steps: result.steps,
        iterations: result.iterations,
      });

      await orch.logger.info('AgentLoop', `Tâche terminée en ${result.iterations} itérations`, {
        steps: result.steps.length,
      });
    } catch (err) {
      broadcast(wss, { type: 'agent_error', taskId, error: err.message });
    }
  })();
});

// POST /api/set-model — changer le modèle actif à chaud
app.post('/api/set-model', (req, res) => {
  const { model } = req.body;
  if (!model) return res.status(400).json({ error: 'model requis' });
  process.env.CODAPP_MODEL = model;
  // Vider le cache des orchestrateurs pour forcer la recréation avec le nouveau modèle
  orchestrators.clear();
  res.json({ ok: true, model });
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
