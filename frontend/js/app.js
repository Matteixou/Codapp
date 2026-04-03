/* ============================================================
   Codapp Web — App Logic v2 (Streaming + AgentLoop)
   ============================================================ */

// ---- State ----
const state = {
  ws: null,
  connected: false,
  thinking: false,
  projectRoot: '',
  selectedFile: null,
  pendingCmd: null,
};

// ---- WS task router : taskId → handler ----
const taskHandlers = new Map();

function registerTask(taskId, handler) {
  taskHandlers.set(taskId, handler);
}

// ---- DOM refs ----
const $ = (id) => document.getElementById(id);
const chat         = $('chat');
const userInput    = $('user-input');
const sendBtn      = $('send-btn');
const subInputs    = $('sub-inputs');
const subCmdLabel  = $('sub-cmd-label');
const fileInput    = $('file-input');
const descInput    = $('desc-input');
const subRunBtn    = $('sub-run-btn');
const subCancelBtn = $('sub-cancel-btn');
const statusDot    = $('status-dot');
const rootLabel    = $('root-label');
const memShort     = $('mem-short');
const memLong      = $('mem-long');
const memIndex     = $('mem-index');
const fileTree     = $('file-tree');
const configPanel  = $('config-panel');
const configToggle = $('config-toggle');
const apiKeyInput  = $('api-key-input');
const rootInput    = $('root-input');
const saveConfigBtn  = $('save-config-btn');
const applyRootBtn   = $('apply-root-btn');
const modelSelect    = $('model-select');
const applyModelBtn  = $('apply-model-btn');
const modelInfo      = $('model-info');
const agentLabel     = $('current-agent-label');
const clearChatBtn = $('clear-chat-btn');
const refreshTree  = $('refresh-tree');

// ============================================================
// WebSocket
// ============================================================
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  state.ws = new WebSocket(`${proto}//${location.host}`);

  state.ws.onopen = () => {
    state.connected = true;
    setStatus('online');
  };

  state.ws.onclose = () => {
    state.connected = false;
    setStatus('offline');
    setTimeout(connectWS, 3000);
  };

  state.ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      handleWSMessage(msg);
    } catch { /* ignore */ }
  };
}

function handleWSMessage(msg) {
  // Route vers le handler de tâche si taskId présent
  if (msg.taskId && taskHandlers.has(msg.taskId)) {
    taskHandlers.get(msg.taskId)(msg);
    if (msg.type === 'agent_done' || msg.type === 'agent_error') {
      taskHandlers.delete(msg.taskId);
    }
    return;
  }

  // Événements globaux
  if (msg.type === 'thinking') {
    setStatus('thinking');
    agentLabel.textContent = `En réflexion… (${msg.command})`;
  }
  if (msg.type === 'done' || msg.type === 'error') {
    setStatus('online');
    agentLabel.textContent = 'Assistant IA';
    loadStatus();
  }
}

function setStatus(s) {
  statusDot.className = `status-dot ${s}`;
  statusDot.title = s === 'online' ? 'Connecté' : s === 'thinking' ? 'En cours…' : 'Déconnecté';
}

// ============================================================
// API helpers
// ============================================================
async function apiCommand(command, args = [], options = {}) {
  const res = await fetch('/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, args, options, projectRoot: state.projectRoot || undefined }),
  });
  return res.json();
}

async function loadStatus() {
  try {
    const q = state.projectRoot ? `?root=${encodeURIComponent(state.projectRoot)}` : '';
    const data = await fetch('/api/status' + q).then(r => r.json());
    if (!data.ok) return;
    state.projectRoot = data.projectRoot;
    rootLabel.textContent = shortPath(data.projectRoot);
    rootLabel.title = data.projectRoot;
    rootInput.value = data.projectRoot;
    memShort.textContent = data.memory.shortTermCount ?? 0;
    memLong.textContent  = data.memory.longTermCount  ?? 0;
    memIndex.textContent = data.memory.hasIndex ? '✓' : '—';
  } catch { /* server not ready */ }
}

async function loadFileTree() {
  try {
    const q = state.projectRoot ? `?root=${encodeURIComponent(state.projectRoot)}` : '';
    const data = await fetch('/api/files' + q).then(r => r.json());
    if (!data.ok) return;
    fileTree.innerHTML = '';
    fileTree.appendChild(buildTreeNode(data.tree, ''));
  } catch { /* ignore */ }
}

// ============================================================
// File tree
// ============================================================
function buildTreeNode(nodes, basePath) {
  const frag = document.createDocumentFragment();
  for (const node of nodes) {
    const path = basePath ? `${basePath}/${node.name}` : node.name;
    const el = document.createElement('div');
    if (node.type === 'dir') {
      el.className = 'tree-dir';
      el.innerHTML = `<span class="tree-icon">📂</span><span class="tree-file-name">${node.name}</span>`;
      const children = document.createElement('div');
      children.className = 'tree-children';
      children.style.display = 'none';
      if (node.children?.length) children.appendChild(buildTreeNode(node.children, path));
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = children.style.display !== 'none';
        children.style.display = open ? 'none' : 'block';
        el.querySelector('.tree-icon').textContent = open ? '📂' : '📁';
      });
      frag.appendChild(el);
      frag.appendChild(children);
    } else {
      el.className = 'tree-file';
      el.innerHTML = `<span class="tree-icon">${fileIcon(node.name)}</span><span class="tree-file-name">${node.name}</span>`;
      el.title = path;
      el.addEventListener('click', () => selectFile(path, el));
      frag.appendChild(el);
    }
  }
  return frag;
}

function selectFile(path, el) {
  document.querySelectorAll('.tree-file.selected').forEach(n => n.classList.remove('selected'));
  el.classList.add('selected');
  state.selectedFile = path;
  if (!subInputs.classList.contains('hidden')) fileInput.value = path;
}

// ============================================================
// Chat rendering helpers
// ============================================================
function removeWelcome() {
  const w = chat.querySelector('.welcome-msg');
  if (w) w.remove();
}

function appendMsg(role, content, agentName = '') {
  removeWelcome();
  const div = document.createElement('div');
  div.className = `msg msg-${role}`;

  const header = document.createElement('div');
  header.className = 'msg-header';
  if (role === 'user') {
    header.innerHTML = `<span>Vous</span>`;
  } else {
    header.innerHTML = agentName
      ? `<span class="agent-badge ${agentName.toLowerCase()}">${agentEmoji(agentName)} ${agentName}</span>`
      : `<span>Codapp</span>`;
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  bubble.innerHTML = formatContent(content);

  // Copy buttons for code blocks
  bubble.querySelectorAll('pre').forEach(pre => addCopyBtn(pre));

  div.appendChild(header);
  div.appendChild(bubble);
  chat.appendChild(div);
  scrollToBottom();
  return div;
}

function addCopyBtn(pre) {
  const wrapper = document.createElement('div');
  const hdr = document.createElement('div');
  hdr.className = 'code-block-header';
  const lang = pre.querySelector('code')?.className?.replace('language-', '') || 'code';
  hdr.innerHTML = `<span>${lang}</span><button class="copy-btn">Copier</button>`;
  hdr.querySelector('.copy-btn').onclick = () => {
    navigator.clipboard.writeText(pre.textContent.trim());
    hdr.querySelector('.copy-btn').textContent = '✓ Copié';
    setTimeout(() => { hdr.querySelector('.copy-btn').textContent = 'Copier'; }, 2000);
  };
  pre.parentNode.insertBefore(wrapper, pre);
  wrapper.appendChild(hdr);
  wrapper.appendChild(pre.cloneNode(true));
  pre.remove();
}

function scrollToBottom() {
  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
}

// ============================================================
// Typewriter effect (pour réponse finale de l'agent)
// ============================================================
function typewriterEffect(element, text, msPerTick = 5) {
  return new Promise(resolve => {
    if (!text) { element.innerHTML = ''; resolve(); return; }
    let i = 0;
    const CHUNK = 5;
    function tick() {
      if (i >= text.length) {
        element.innerHTML = formatContent(text);
        element.querySelectorAll('pre').forEach(addCopyBtn);
        resolve();
        return;
      }
      element.textContent = text.slice(0, i + CHUNK);
      i += CHUNK;
      setTimeout(tick, msPerTick);
    }
    tick();
  });
}

// ============================================================
// Étapes de l'agent (affiché pendant l'exécution)
// ============================================================
const TOOL_ICONS = {
  read_file: '📖', write_file: '✍️', list_directory: '📂',
  search_code: '🔍', run_command: '⚡', git_status: '📊', git_diff: '📋',
};

function appendAgentStep(container, msg) {
  // Enlever l'indicateur de chargement initial
  const thinking = container.querySelector('.agent-thinking');
  if (thinking) thinking.remove();

  const step = document.createElement('div');
  step.className = 'agent-step new';
  const icon = TOOL_ICONS[msg.tool] || '🔧';
  const arg  = msg.args?.path || msg.args?.query || msg.args?.command || '';
  step.innerHTML =
    `<span class="step-icon">${icon}</span>` +
    `<span class="step-tool">${escapeHtml(msg.tool)}</span>` +
    (arg ? `<span class="step-arg">${escapeHtml(String(arg).slice(0, 60))}</span>` : '');
  container.appendChild(step);
  // Retirer l'animation après
  setTimeout(() => step.classList.remove('new'), 400);
}

// ============================================================
// Commande structurée (/api/command)
// ============================================================
async function sendCommand(command, args = [], options = {}) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = `${command}…`;

  // Bulle de chargement
  const loadDiv = appendLoadingBubble(command);

  try {
    const res = await apiCommand(command, args, options);
    loadDiv.remove();
    const agentName = res.result?.agent || 'Orchestrator';
    appendMsg('agent', renderResult(res.result), agentName);
    loadStatus();
  } catch (err) {
    loadDiv.remove();
    appendMsg('agent', `<span class="msg-status error">✗ Erreur : ${escapeHtml(err.message)}</span>`);
  } finally {
    state.thinking = false;
    sendBtn.disabled = false;
    setStatus('online');
    agentLabel.textContent = 'Assistant IA';
  }
}

function appendLoadingBubble(label) {
  removeWelcome();
  const div = document.createElement('div');
  div.className = 'msg msg-agent';
  div.innerHTML = `
    <div class="msg-header"><span>Codapp</span></div>
    <div class="msg-bubble">
      <span class="thinking-dots"><span>●</span><span>●</span><span>●</span></span>
      <span style="font-size:12px;color:var(--text-muted);margin-left:8px">${escapeHtml(label)}…</span>
    </div>`;
  chat.appendChild(div);
  scrollToBottom();
  return div;
}

// ============================================================
// Streaming SSE (/api/stream) — réponses rapides sans outils
// ============================================================
async function sendStreamText(userText) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = 'Génération…';

  removeWelcome();

  // Créer la bulle de streaming
  const msgDiv = document.createElement('div');
  msgDiv.className = 'msg msg-agent';
  msgDiv.innerHTML = `
    <div class="msg-header"><span>Codapp</span></div>
    <div class="msg-bubble stream-bubble"></div>`;
  chat.appendChild(msgDiv);
  const bubble = msgDiv.querySelector('.stream-bubble');

  let fullText = '';
  let renderTimer = null;

  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      bubble.textContent = fullText;
      scrollToBottom();
    }, 25);
  }

  try {
    const res = await fetch('/api/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: userText }],
        projectRoot: state.projectRoot || undefined,
      }),
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(line.slice(6));
          if (data.done) break;
          if (data.error) throw new Error(data.error);
          if (data.delta) { fullText += data.delta; scheduleRender(); }
        } catch (e) { if (e.message !== 'undefined') throw e; }
      }
    }

    if (renderTimer) clearTimeout(renderTimer);
    bubble.innerHTML = formatContent(fullText);
    bubble.querySelectorAll('pre').forEach(addCopyBtn);
    scrollToBottom();

  } catch (err) {
    bubble.innerHTML = `<span class="msg-status error">✗ ${escapeHtml(err.message)}</span>`;
  } finally {
    state.thinking = false;
    sendBtn.disabled = false;
    setStatus('online');
    agentLabel.textContent = 'Assistant IA';
    loadStatus();
  }
}

// ============================================================
// Boucle agentique (/api/agent) — tâches complexes avec outils
// ============================================================
async function sendAgentTask(userText) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = 'Agent autonome…';

  removeWelcome();

  // Bulle de progression avec steps
  const agentId = 'agent-' + Date.now();
  const msgDiv = document.createElement('div');
  msgDiv.className = 'msg msg-agent';
  msgDiv.innerHTML = `
    <div class="msg-header">
      <span class="agent-badge orchestrator">⚡ Agent autonome</span>
    </div>
    <div class="msg-bubble" id="${agentId}">
      <div class="agent-steps" id="${agentId}-steps">
        <div class="agent-thinking">
          <span class="thinking-dots"><span>●</span><span>●</span><span>●</span></span>
          <span class="thinking-label">Analyse de la demande…</span>
        </div>
      </div>
    </div>`;
  chat.appendChild(msgDiv);
  const bubble    = document.getElementById(agentId);
  const stepsDiv  = document.getElementById(agentId + '-steps');

  try {
    const res = await fetch('/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request: userText, projectRoot: state.projectRoot || undefined }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erreur serveur');

    const { taskId } = data;

    await new Promise((resolve, reject) => {
      registerTask(taskId, (msg) => {
        if (msg.type === 'agent_step' && msg.tool) {
          appendAgentStep(stepsDiv, msg);
          scrollToBottom();
        }
        if (msg.type === 'agent_done') {
          // Remplacer les steps par la réponse finale (typewriter)
          const answerDiv = document.createElement('div');
          answerDiv.className = 'agent-answer';
          bubble.innerHTML = '';
          bubble.appendChild(answerDiv);
          scrollToBottom();

          typewriterEffect(answerDiv, msg.answer || '').then(() => {
            // Résumé des étapes en accordéon
            if (msg.steps?.length) {
              const details = document.createElement('details');
              details.className = 'agent-steps-summary';
              details.innerHTML =
                `<summary>📋 ${msg.steps.length} action(s) · ${msg.iterations} itération(s)</summary>` +
                `<div class="steps-list">${msg.steps.map(s =>
                  `<div class="step-item"><code>${escapeHtml(s.tool)}</code> <span class="step-args">${escapeHtml(JSON.stringify(s.args))}</span></div>`
                ).join('')}</div>`;
              bubble.appendChild(details);
            }
            scrollToBottom();
          });
          resolve();
        }
        if (msg.type === 'agent_error') {
          bubble.innerHTML = `<span class="msg-status error">✗ ${escapeHtml(msg.error)}</span>`;
          reject(new Error(msg.error));
        }
      });
    });

  } catch (err) {
    if (!bubble.querySelector('.msg-status')) {
      bubble.innerHTML = `<span class="msg-status error">✗ ${escapeHtml(err.message)}</span>`;
    }
  } finally {
    state.thinking = false;
    sendBtn.disabled = false;
    setStatus('online');
    agentLabel.textContent = 'Assistant IA';
    loadStatus();
    scrollToBottom();
  }
}

// ============================================================
// Résultat d'une commande structurée
// ============================================================
function renderResult(result) {
  if (!result) return 'Aucun résultat';
  if (result.status === 'FAILED') {
    return `<span class="msg-status error">✗ ${escapeHtml(result.error || 'Inconnu')}</span>`;
  }
  const data = result.data;
  if (!data) return `<span class="msg-status success">✓ Succès</span>`;

  switch (data.type) {
    case 'explain': case 'analysis': case 'refactor': case 'fix':
    case 'diagnose': case 'generate': case 'optimize': case 'audit':
    case 'complexity': case 'chat':
      return formatContent(data.content || data.response || JSON.stringify(data, null, 2));

    case 'index':
      return `<span class="msg-status success">✓ Projet indexé</span>` +
        `<pre>${escapeHtml(JSON.stringify(data.stats, null, 2))}</pre>` +
        (data.summary ? `<pre>${escapeHtml(data.summary)}</pre>` : '');

    case 'search':    return renderSearch(data);
    case 'test': case 'tests':
      return formatContent(data.content || data.tests || JSON.stringify(data));

    case 'run':
      return `<pre>${escapeHtml(data.stdout || '')}${data.stderr ? '\n[stderr]\n' + data.stderr : ''}</pre>`;

    case 'apply':
      return `<span class="msg-status success">✓ Fichier écrit : <code>${escapeHtml(data.file)}</code></span>`;

    case 'dry-run':
      return `<span class="msg-status info">🔵 DRY RUN — ${escapeHtml(data.message)}</span>`;

    case 'plan':      return renderPlan(data);
    case 'pipeline':
      return `<span class="msg-status success">✓ Pipeline terminé (${data.stepsCompleted} étapes)</span>`;

    default:
      return formatContent(JSON.stringify(data, null, 2));
  }
}

function renderSearch(data) {
  let html = `<div class="search-header">Résultats pour <code>${escapeHtml(data.query)}</code></div>`;
  if (!data.codeMatches?.length && !data.indexMatches?.length) {
    return html + '<span style="color:var(--text-muted)">Aucun résultat.</span>';
  }
  if (data.codeMatches?.length) {
    html += `<strong>${data.codeMatches.length} correspondance(s)</strong>`;
    for (const m of data.codeMatches.slice(0, 5)) {
      html += `<pre>${escapeHtml(`${m.file}:${m.line || ''}\n${m.content || ''}`)}</pre>`;
    }
  }
  if (data.indexMatches?.length) {
    html += `<strong>${data.indexMatches.length} fichier(s) pertinent(s)</strong><ul>`;
    for (const f of data.indexMatches) {
      html += `<li><code>${escapeHtml(f.path || f)}</code></li>`;
    }
    html += '</ul>';
  }
  return html;
}

function renderPlan(data) {
  if (!data.steps) return formatContent(JSON.stringify(data, null, 2));
  let html = `<strong>Plan : ${escapeHtml(data.title || '')}</strong><ol style="margin-top:8px">`;
  for (const step of data.steps) {
    html += `<li><strong>${escapeHtml(step.command)}</strong> — ${escapeHtml(step.description || '')}</li>`;
  }
  return html + '</ol>';
}

// ============================================================
// Routage principal
// ============================================================
const KNOWN_CMDS = new Set([
  'explain','scan','create','refactor','fix','diagnose','read','run',
  'index','search','plan','watch','test','runtest','optimize','audit','complexity',
]);

async function handleSend() {
  const text = userInput.value.trim();
  if (!text || state.thinking) return;

  userInput.value = '';
  autoResize();

  const firstWord = text.split(/\s+/)[0].toLowerCase();
  const rest      = text.slice(firstWord.length).trim();

  if (KNOWN_CMDS.has(firstWord) && rest) {
    // "explain path/to/file.js"
    appendMsg('user', escapeHtml(text));
    await sendCommand(firstWord, [rest]);
  } else if (KNOWN_CMDS.has(text.toLowerCase())) {
    // Commande seule sans argument
    appendMsg('user', `<code>${escapeHtml(text)}</code>`);
    await sendCommand(text.toLowerCase(), []);
  } else {
    // Langage naturel → Agent autonome
    appendMsg('user', escapeHtml(text));
    await sendAgentTask(text);
  }
}

// ============================================================
// Boutons d'action rapide
// ============================================================
document.querySelectorAll('.action-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd  = btn.dataset.cmd;
    const type = btn.dataset.type;

    if (type === 'none') {
      appendMsg('user', `<code>${cmd}</code>`);
      sendCommand(cmd, []);
      return;
    }

    subCmdLabel.textContent = cmd;
    subInputs.classList.remove('hidden');
    fileInput.classList.remove('hidden');
    fileInput.value = state.selectedFile || '';

    if (type === 'create') {
      fileInput.placeholder = 'Nom du fichier (ex: utils/helpers.js)';
      descInput.classList.remove('hidden');
      descInput.placeholder = 'Description du fichier à créer…';
    } else if (type === 'dir') {
      fileInput.placeholder = 'Dossier (ex: src/) ou vide pour tout le projet';
      descInput.classList.add('hidden');
    } else {
      fileInput.placeholder = 'chemin/vers/fichier.js';
      descInput.classList.add('hidden');
    }

    state.pendingCmd = { cmd, type };
    fileInput.focus();
  });
});

subRunBtn.addEventListener('click', runSubCmd);
fileInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSubCmd(); });

function runSubCmd() {
  if (!state.pendingCmd) return;
  const { cmd } = state.pendingCmd;
  const file = fileInput.value.trim();
  const desc = descInput.value.trim();
  const args = file ? [file] : [];
  const options = desc ? { description: desc } : {};

  appendMsg('user', `<code>${escapeHtml(file ? `${cmd} ${file}` : cmd)}</code>`);
  subInputs.classList.add('hidden');
  fileInput.value = '';
  descInput.value = '';
  state.pendingCmd = null;
  sendCommand(cmd, args, options);
}

subCancelBtn.addEventListener('click', () => {
  subInputs.classList.add('hidden');
  state.pendingCmd = null;
});

// ============================================================
// Config panel
// ============================================================
configToggle.addEventListener('click', () => configPanel.classList.toggle('hidden'));

saveConfigBtn.addEventListener('click', async () => {
  const key = apiKeyInput.value.trim();
  if (!key) return;
  try {
    await apiCommand('config', [], { key: 'MISTRAL_API_KEY', value: key });
    saveConfigBtn.textContent = '✓ Sauvegardé';
    setTimeout(() => { saveConfigBtn.textContent = 'Sauvegarder'; }, 2000);
  } catch { /* ignore */ }
});

applyRootBtn.addEventListener('click', async () => {
  const root = rootInput.value.trim();
  if (!root) return;
  state.projectRoot = root;
  await loadStatus();
  await loadFileTree();
  applyRootBtn.textContent = '✓ Appliqué';
  setTimeout(() => { applyRootBtn.textContent = 'Appliquer'; }, 2000);
});

// ============================================================
// Clavier / input
// ============================================================
sendBtn.addEventListener('click', handleSend);

userInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});

userInput.addEventListener('input', autoResize);

function autoResize() {
  userInput.style.height = 'auto';
  userInput.style.height = Math.min(userInput.scrollHeight, 160) + 'px';
}

// Exemples cliquables
document.querySelectorAll('.cmd-examples code').forEach(code => {
  code.addEventListener('click', () => {
    userInput.value = code.textContent;
    userInput.focus();
    autoResize();
  });
});

clearChatBtn.addEventListener('click', () => {
  chat.innerHTML = `
    <div class="welcome-msg">
      <div class="welcome-icon">⚡</div>
      <h2>Bienvenue sur Codapp</h2>
      <p>Posez une question, sélectionnez une action rapide, ou entrez une commande.</p>
      <div class="cmd-examples">
        <code>explain core/orchestrator.js</code>
        <code>fix agents/analyzer.js</code>
        <code>test tools/fsTool.js</code>
        <code>Crée une fonction de validation email</code>
      </div>
    </div>`;
  chat.querySelectorAll('.cmd-examples code').forEach(code => {
    code.addEventListener('click', () => {
      userInput.value = code.textContent;
      userInput.focus();
      autoResize();
    });
  });
});

refreshTree.addEventListener('click', loadFileTree);

// ============================================================
// Format helpers
// ============================================================
function formatContent(text) {
  if (!text) return '';
  let html = escapeHtml(String(text));
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code class="language-${lang || 'text'}">${code.trim()}</code></pre>`);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  html = html.replace(/^---$/gm, '<hr>');
  html = html.replace(/^[*-] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
  html = html.replace(/\n(?!<[\/]?(ul|ol|li|h[123]|pre|hr))/g, '<br>');
  return html;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function agentEmoji(name) {
  const m = { analyzer:'🔎', generator:'✨', debugger:'🐛', optimizer:'🚀', tester:'🧪', filemanager:'📁', orchestrator:'⚡' };
  return m[name?.toLowerCase()] || '🤖';
}

function fileIcon(name) {
  if (/\.(js|mjs)$/.test(name)) return '📜';
  if (/\.json$/.test(name))  return '🔧';
  if (/\.md$/.test(name))    return '📄';
  if (/\.css$/.test(name))   return '🎨';
  if (/\.html$/.test(name))  return '🌐';
  if (/\.ts$/.test(name))    return '📘';
  if (/\.py$/.test(name))    return '🐍';
  if (/\.env/.test(name))    return '🔑';
  return '📃';
}

function shortPath(p) {
  const parts = p.replace(/\\/g, '/').split('/');
  return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : p;
}

// ============================================================
// Sélecteur de modèle
// ============================================================
async function loadModels() {
  try {
    const data = await fetch('/api/models').then(r => r.json());
    if (!data.ok || !modelSelect) return;

    modelSelect.innerHTML = '';
    const currentModel = localStorage.getItem('codapp_model') || '';

    for (const m of data.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name || m.id;
      if (m.size) opt.textContent += ` — ${m.size}`;
      if (m.id === currentModel) opt.selected = true;
      modelSelect.appendChild(opt);
    }

    // Afficher les infos sur le provider
    if (modelInfo) {
      const icon = data.provider === 'ollama' ? '🟢 Ollama (local, gratuit, illimité)' : '🔵 Mistral API (payant à la consommation)';
      modelInfo.innerHTML = `<span class="provider-badge">${icon}</span>`;
      if (data.error) modelInfo.innerHTML += `<span class="provider-error"> — ${escapeHtml(data.error)}</span>`;
    }
  } catch { /* ignore */ }
}

applyModelBtn?.addEventListener('click', () => {
  const model = modelSelect?.value;
  if (!model) return;
  localStorage.setItem('codapp_model', model);
  // Envoyer au serveur via une commande config
  fetch('/api/set-model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
  }).catch(() => {});
  applyModelBtn.textContent = '✓ Appliqué';
  setTimeout(() => { applyModelBtn.textContent = 'Appliquer'; }, 2000);

  // Mettre à jour le badge dans le topbar
  agentLabel.textContent = `Modèle : ${model}`;
  setTimeout(() => { agentLabel.textContent = 'Assistant IA'; }, 3000);
});

// ============================================================
// Init
// ============================================================
connectWS();
loadStatus();
loadFileTree();
loadModels();
