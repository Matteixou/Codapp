/* ============================================================
   Codapp Web — App Logic v3
   Nouveautés : syntax highlighting, historique persistant,
   multi-tours, autocomplétion fichiers, export Markdown,
   navigation clavier ↑↓ dans l'historique
   ============================================================ */

// ============================================================
// Auth — vérification au démarrage
// ============================================================
(function checkAuth() {
  const token = localStorage.getItem('codapp_auth_token');
  if (!token) {
    window.location.href = '/login.html';
    throw new Error('Redirect to login'); // Stop script execution
  }
})();

// Helper : retourne l'en-tête Authorization pour toutes les requêtes API
function authHeaders(extra = {}) {
  const token = localStorage.getItem('codapp_auth_token');
  return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, ...extra };
}

// En cas de réponse 401 : déconnexion propre
function handleUnauthorized() {
  localStorage.removeItem('codapp_auth_token');
  localStorage.removeItem('codapp_username');
  window.location.href = '/login.html';
}

// Wrapper fetch qui gère automatiquement le 401
async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: authHeaders(options.headers || {}),
  });
  if (res.status === 401) {
    handleUnauthorized();
    throw new Error('Unauthorized');
  }
  return res;
}

// ============================================================
// State
// ============================================================
const state = {
  ws: null,
  connected: false,
  thinking: false,
  projectRoot: '',
  selectedFile: null,
  pendingCmd: null,
  // Historique de conversation LLM (multi-tours)
  conversationHistory: [],
  // Navigation ↑↓ dans les messages envoyés
  inputHistory: JSON.parse(localStorage.getItem('codapp_input_history') || '[]'),
  inputHistoryIdx: -1,
  inputDraft: '',
  // Cache des chemins de fichiers pour autocomplétion
  filePaths: [],
};

// WS task router
const taskHandlers = new Map();
function registerTask(id, fn) { taskHandlers.set(id, fn); }

// ============================================================
// DOM refs
// ============================================================
const $ = id => document.getElementById(id);
const chat          = $('chat');
const userInput     = $('user-input');
const sendBtn       = $('send-btn');
const subInputs     = $('sub-inputs');
const subCmdLabel   = $('sub-cmd-label');
const fileInput     = $('file-input');
const descInput     = $('desc-input');
const subRunBtn     = $('sub-run-btn');
const subCancelBtn  = $('sub-cancel-btn');
const statusDot     = $('status-dot');
const rootLabel     = $('root-label');
const memShort      = $('mem-short');
const memLong       = $('mem-long');
const memIndex      = $('mem-index');
const fileTree      = $('file-tree');
const configPanel   = $('config-panel');
const configToggle  = $('config-toggle');
const apiKeyInput   = $('api-key-input');
const rootInput     = $('root-input');
const saveConfigBtn = $('save-config-btn');
const applyRootBtn  = $('apply-root-btn');
const modelSelect   = $('model-select');
const applyModelBtn = $('apply-model-btn');
const modelInfo     = $('model-info');
const agentLabel    = $('current-agent-label');
const clearChatBtn  = $('clear-chat-btn');
const refreshTree   = $('refresh-tree');

// ============================================================
// Historique persistant du chat (localStorage)
// ============================================================
const HISTORY_KEY = 'codapp_chat_history';
const MAX_SAVED   = 60;

function saveChatHistory() {
  const msgs = [...chat.querySelectorAll('.msg')].map(el => ({
    role:    el.classList.contains('msg-user') ? 'user' : 'agent',
    html:    el.querySelector('.msg-bubble')?.innerHTML || '',
    agent:   el.querySelector('.agent-badge')?.textContent?.trim() || '',
  }));
  localStorage.setItem(HISTORY_KEY, JSON.stringify(msgs.slice(-MAX_SAVED)));
}

function restoreChatHistory() {
  const raw = localStorage.getItem(HISTORY_KEY);
  if (!raw) return;
  try {
    const msgs = JSON.parse(raw);
    if (!msgs.length) return;
    removeWelcome();
    for (const m of msgs) {
      const div = document.createElement('div');
      div.className = `msg msg-${m.role}`;
      const header = document.createElement('div');
      header.className = 'msg-header';
      if (m.role === 'user') {
        header.innerHTML = '<span>Vous</span>';
      } else {
        const name = m.agent || 'Codapp';
        header.innerHTML = `<span class="agent-badge orchestrator">${name}</span>`;
      }
      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.innerHTML = m.html;
      div.appendChild(header);
      div.appendChild(bubble);
      chat.appendChild(div);
    }
    scrollToBottom();
  } catch { /* ignore */ }
}

// ============================================================
// WebSocket
// ============================================================
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  state.ws = new WebSocket(`${proto}//${location.host}`);
  state.ws.onopen  = () => { state.connected = true;  setStatus('online'); };
  state.ws.onclose = () => { state.connected = false; setStatus('offline'); setTimeout(connectWS, 3000); };
  state.ws.onmessage = ev => {
    try { handleWSMessage(JSON.parse(ev.data)); } catch { /* ignore */ }
  };
}

function handleWSMessage(msg) {
  if (msg.taskId && taskHandlers.has(msg.taskId)) {
    taskHandlers.get(msg.taskId)(msg);
    if (msg.type === 'agent_done' || msg.type === 'agent_error') taskHandlers.delete(msg.taskId);
    return;
  }
  if (msg.type === 'thinking') { setStatus('thinking'); agentLabel.textContent = `${msg.command}…`; }
  if (msg.type === 'done' || msg.type === 'error') { setStatus('online'); agentLabel.textContent = 'Assistant IA'; loadStatus(); }
}

function setStatus(s) {
  statusDot.className = `status-dot ${s}`;
  statusDot.title = s === 'online' ? 'Connecté' : s === 'thinking' ? 'En cours…' : 'Déconnecté';
}

// ============================================================
// API
// ============================================================
async function apiCommand(command, args = [], options = {}) {
  const res = await apiFetch('/api/command', {
    method: 'POST',
    body: JSON.stringify({ command, args, options, projectRoot: state.projectRoot || undefined }),
  });
  return res.json();
}

async function loadStatus() {
  try {
    const q = state.projectRoot ? `?root=${encodeURIComponent(state.projectRoot)}` : '';
    const data = await apiFetch('/api/status' + q).then(r => r.json());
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
    const data = await apiFetch('/api/files' + q).then(r => r.json());
    if (!data.ok) return;
    state.filePaths = [];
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
      el.addEventListener('click', e => {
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
      state.filePaths.push(path);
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
// Autocomplétion chemins de fichiers
// ============================================================
let autocompleteBox = null;

function showAutocomplete(input, query) {
  hideAutocomplete();
  if (!query || !state.filePaths.length) return;

  const matches = state.filePaths
    .filter(p => p.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 8);
  if (!matches.length) return;

  autocompleteBox = document.createElement('div');
  autocompleteBox.className = 'autocomplete-box';
  for (const match of matches) {
    const item = document.createElement('div');
    item.className = 'autocomplete-item';
    item.textContent = match;
    item.addEventListener('mousedown', e => {
      e.preventDefault();
      const words = input.value.split(/\s+/);
      words[words.length - 1] = match;
      input.value = words.join(' ');
      hideAutocomplete();
      input.focus();
    });
    autocompleteBox.appendChild(item);
  }

  const rect = input.getBoundingClientRect();
  autocompleteBox.style.left   = rect.left + 'px';
  autocompleteBox.style.top    = (rect.bottom + 4) + 'px';
  autocompleteBox.style.width  = rect.width + 'px';
  document.body.appendChild(autocompleteBox);
}

function hideAutocomplete() {
  autocompleteBox?.remove();
  autocompleteBox = null;
}

userInput.addEventListener('input', () => {
  autoResize();
  const words = userInput.value.split(/\s+/);
  const last  = words[words.length - 1];
  if (last.includes('/') || last.endsWith('.js') || last.endsWith('.ts') || last.endsWith('.py')) {
    showAutocomplete(userInput, last);
  } else {
    hideAutocomplete();
  }
});

document.addEventListener('click', e => {
  if (!autocompleteBox?.contains(e.target)) hideAutocomplete();
});

// ============================================================
// Chat rendering
// ============================================================
function removeWelcome() {
  chat.querySelector('.welcome-msg')?.remove();
}

function appendMsg(role, content, agentName = '', save = true) {
  removeWelcome();
  const div = document.createElement('div');
  div.className = `msg msg-${role}`;

  const header = document.createElement('div');
  header.className = 'msg-header';
  if (role === 'user') {
    header.innerHTML = `<span>Vous</span><span class="msg-time">${timestamp()}</span>`;
  } else {
    const badge = agentName
      ? `<span class="agent-badge ${agentName.toLowerCase()}">${agentEmoji(agentName)} ${agentName}</span>`
      : `<span>Codapp</span>`;
    header.innerHTML = badge + `<span class="msg-time">${timestamp()}</span>`;
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  bubble.innerHTML = formatContent(content);

  bubble.querySelectorAll('pre code').forEach(block => {
    if (window.Prism) Prism.highlightElement(block);
    addCopyBtn(block.parentElement);
  });

  div.appendChild(header);
  div.appendChild(bubble);
  chat.appendChild(div);
  scrollToBottom();
  if (save) saveChatHistory();
  return div;
}

function addCopyBtn(pre) {
  if (pre.previousSibling?.classList?.contains('code-block-header')) return;
  const hdr  = document.createElement('div');
  hdr.className = 'code-block-header';
  const lang = pre.querySelector('code')?.className?.replace('language-', '') || 'code';
  hdr.innerHTML = `<span>${lang}</span><button class="copy-btn">Copier</button>`;
  hdr.querySelector('.copy-btn').onclick = () => {
    navigator.clipboard.writeText(pre.textContent.trim());
    hdr.querySelector('.copy-btn').textContent = '✓ Copié';
    setTimeout(() => { hdr.querySelector('.copy-btn').textContent = 'Copier'; }, 2000);
  };
  pre.parentNode.insertBefore(hdr, pre);
}

function scrollToBottom() {
  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
}

function timestamp() {
  return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// ============================================================
// Typewriter
// ============================================================
function typewriterEffect(element, text, msPerTick = 4) {
  return new Promise(resolve => {
    if (!text) { element.innerHTML = ''; resolve(); return; }
    let i = 0;
    const CHUNK = 6;
    const tick = () => {
      if (i >= text.length) {
        element.innerHTML = formatContent(text);
        element.querySelectorAll('pre code').forEach(b => {
          if (window.Prism) Prism.highlightElement(b);
          addCopyBtn(b.parentElement);
        });
        saveChatHistory();
        resolve();
        return;
      }
      element.textContent = text.slice(0, i + CHUNK);
      i += CHUNK;
      setTimeout(tick, msPerTick);
    };
    tick();
  });
}

// ============================================================
// Agent steps
// ============================================================
const TOOL_ICONS = {
  read_file:'📖', write_file:'✍️', list_directory:'📂',
  search_code:'🔍', run_command:'⚡', git_status:'📊', git_diff:'📋',
};

function appendAgentStep(container, msg) {
  container.querySelector('.agent-thinking')?.remove();
  const step = document.createElement('div');
  step.className = 'agent-step new';
  const icon = TOOL_ICONS[msg.tool] || '🔧';
  const arg  = msg.args?.path || msg.args?.query || msg.args?.command || '';
  step.innerHTML =
    `<span class="step-icon">${icon}</span>` +
    `<span class="step-tool">${escapeHtml(msg.tool)}</span>` +
    (arg ? `<span class="step-arg">${escapeHtml(String(arg).slice(0, 60))}</span>` : '');
  container.appendChild(step);
  setTimeout(() => step.classList.remove('new'), 400);
}

// ============================================================
// Commande structurée
// ============================================================
async function sendCommand(command, args = [], options = {}) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = `${command}…`;

  const loadDiv = appendLoadingBubble(command);
  try {
    const res = await apiCommand(command, args, options);
    loadDiv.remove();
    const agentName = res.result?.agent || 'Orchestrator';
    appendMsg('agent', renderResult(res.result), agentName);
    loadStatus();
  } catch (err) {
    loadDiv.remove();
    appendMsg('agent', `<span class="msg-status error">✗ ${escapeHtml(err.message)}</span>`);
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
// Streaming SSE — conversation multi-tours
// ============================================================
async function sendStreamText(userText) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = 'Génération…';

  removeWelcome();

  // Ajouter au multi-tour
  state.conversationHistory.push({ role: 'user', content: userText });
  // Garder les 20 derniers messages max pour ne pas saturer le contexte
  if (state.conversationHistory.length > 20) {
    state.conversationHistory = state.conversationHistory.slice(-20);
  }

  const msgDiv = document.createElement('div');
  msgDiv.className = 'msg msg-agent';
  msgDiv.innerHTML = `
    <div class="msg-header"><span>Codapp</span><span class="msg-time">${timestamp()}</span></div>
    <div class="msg-bubble stream-bubble"></div>`;
  chat.appendChild(msgDiv);
  const bubble = msgDiv.querySelector('.stream-bubble');

  let fullText  = '';
  let renderTimer = null;
  const scheduleRender = () => {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      bubble.textContent = fullText;
      scrollToBottom();
    }, 20);
  };

  try {
    const res = await apiFetch('/api/stream', {
      method: 'POST',
      body: JSON.stringify({
        messages:    state.conversationHistory,
        projectRoot: state.projectRoot || undefined,
      }),
    });

    const reader  = res.body.getReader();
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
          if (data.done)  break;
          if (data.error) throw new Error(data.error);
          if (data.delta) { fullText += data.delta; scheduleRender(); }
        } catch (e) { if (e.message !== 'undefined') throw e; }
      }
    }

    if (renderTimer) clearTimeout(renderTimer);
    bubble.innerHTML = formatContent(fullText);
    bubble.querySelectorAll('pre code').forEach(b => {
      if (window.Prism) Prism.highlightElement(b);
      addCopyBtn(b.parentElement);
    });
    scrollToBottom();

    // Ajouter la réponse dans l'historique
    state.conversationHistory.push({ role: 'assistant', content: fullText });
    saveChatHistory();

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
// Boucle agentique
// ============================================================
async function sendAgentTask(userText) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;
  setStatus('thinking');
  agentLabel.textContent = 'Agent autonome…';

  removeWelcome();

  const agentId = 'agent-' + Date.now();
  const msgDiv  = document.createElement('div');
  msgDiv.className = 'msg msg-agent';
  msgDiv.innerHTML = `
    <div class="msg-header">
      <span class="agent-badge orchestrator">⚡ Agent autonome</span>
      <span class="msg-time">${timestamp()}</span>
    </div>
    <div class="msg-bubble" id="${agentId}">
      <div class="agent-steps" id="${agentId}-steps">
        <div class="agent-thinking">
          <span class="thinking-dots"><span>●</span><span>●</span><span>●</span></span>
          <span class="thinking-label">Analyse…</span>
        </div>
      </div>
    </div>`;
  chat.appendChild(msgDiv);
  const bubble   = document.getElementById(agentId);
  const stepsDiv = document.getElementById(agentId + '-steps');

  try {
    const res = await apiFetch('/api/agent', {
      method: 'POST',
      body: JSON.stringify({ request: userText, projectRoot: state.projectRoot || undefined }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erreur serveur');

    await new Promise((resolve, reject) => {
      registerTask(data.taskId, msg => {
        if (msg.type === 'agent_step' && msg.tool) {
          appendAgentStep(stepsDiv, msg);
          scrollToBottom();
        }
        if (msg.type === 'agent_done') {
          const answerDiv = document.createElement('div');
          answerDiv.className = 'agent-answer';
          bubble.innerHTML = '';
          bubble.appendChild(answerDiv);
          scrollToBottom();

          typewriterEffect(answerDiv, msg.answer || '').then(() => {
            if (msg.steps?.length) {
              const details = document.createElement('details');
              details.className = 'agent-steps-summary';
              details.innerHTML =
                `<summary>📋 ${msg.steps.length} action(s) · ${msg.iterations} itération(s)</summary>` +
                `<div class="steps-list">${msg.steps.map(s =>
                  `<div class="step-item"><code>${escapeHtml(s.tool)}</code> <span class="step-args">${escapeHtml(JSON.stringify(s.args).slice(0, 80))}</span></div>`
                ).join('')}</div>`;
              bubble.appendChild(details);
            }
            scrollToBottom();
          });

          // Stocker dans l'historique multi-tours
          state.conversationHistory.push({ role: 'user', content: userText });
          state.conversationHistory.push({ role: 'assistant', content: msg.answer || '' });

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
// Export Markdown
// ============================================================
function exportToMarkdown() {
  const lines = ['# Conversation Codapp', `_Exporté le ${new Date().toLocaleString('fr-FR')}_`, ''];
  for (const msg of chat.querySelectorAll('.msg')) {
    const role   = msg.classList.contains('msg-user') ? '**Vous**' : '**Codapp**';
    const bubble = msg.querySelector('.msg-bubble');
    if (!bubble) continue;
    // Extraire le texte brut (pas le HTML)
    const text = bubble.innerText || bubble.textContent || '';
    lines.push(`### ${role}`, '', text.trim(), '');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `codapp-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================
// Rendu résultats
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
        `<pre><code class="language-json">${escapeHtml(JSON.stringify(data.stats, null, 2))}</code></pre>` +
        (data.summary ? `<pre>${escapeHtml(data.summary)}</pre>` : '');
    case 'search':  return renderSearch(data);
    case 'test': case 'tests':
      return formatContent(data.content || data.tests || JSON.stringify(data));
    case 'run':
      return `<pre><code class="language-bash">${escapeHtml(data.stdout || '')}${data.stderr ? '\n[stderr]\n' + data.stderr : ''}</code></pre>`;
    case 'apply':
      return `<span class="msg-status success">✓ Fichier écrit : <code>${escapeHtml(data.file)}</code></span>`;
    case 'dry-run':
      return `<span class="msg-status info">🔵 DRY RUN — ${escapeHtml(data.message)}</span>`;
    case 'plan':    return renderPlan(data);
    case 'pipeline':
      return `<span class="msg-status success">✓ Pipeline terminé (${data.stepsCompleted} étapes)</span>`;
    default:
      return `<pre><code class="language-json">${escapeHtml(JSON.stringify(data, null, 2))}</code></pre>`;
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
      html += `<pre><code class="language-javascript">${escapeHtml(`${m.file}:${m.line || ''}\n${m.content || ''}`)}</code></pre>`;
    }
  }
  if (data.indexMatches?.length) {
    html += `<strong>${data.indexMatches.length} fichier(s) pertinent(s)</strong><ul>`;
    for (const f of data.indexMatches) html += `<li><code>${escapeHtml(f.path || f)}</code></li>`;
    html += '</ul>';
  }
  return html;
}

function renderPlan(data) {
  if (!data.steps) return formatContent(JSON.stringify(data, null, 2));
  let html = `<strong>Plan : ${escapeHtml(data.title || '')}</strong><ol style="margin-top:8px">`;
  for (const s of data.steps) html += `<li><strong>${escapeHtml(s.command)}</strong> — ${escapeHtml(s.description || '')}</li>`;
  return html + '</ol>';
}

// ============================================================
// Routage principal
// ============================================================
const KNOWN_CMDS = new Set([
  'explain','scan','create','refactor','fix','diagnose','read','run',
  'index','search','plan','watch','test','runtest','optimize','audit','complexity',
]);

function pushInputHistory(text) {
  state.inputHistory = state.inputHistory.filter(t => t !== text);
  state.inputHistory.push(text);
  if (state.inputHistory.length > 50) state.inputHistory.shift();
  localStorage.setItem('codapp_input_history', JSON.stringify(state.inputHistory));
  state.inputHistoryIdx = -1;
}

async function handleSend() {
  const text = userInput.value.trim();
  if (!text || state.thinking) return;

  userInput.value = '';
  autoResize();
  hideAutocomplete();
  pushInputHistory(text);

  const first = text.split(/\s+/)[0].toLowerCase();
  const rest  = text.slice(first.length).trim();

  if (KNOWN_CMDS.has(first) && rest) {
    appendMsg('user', escapeHtml(text));
    await sendCommand(first, [rest]);
  } else if (KNOWN_CMDS.has(text.toLowerCase())) {
    appendMsg('user', `<code>${escapeHtml(text)}</code>`);
    await sendCommand(text.toLowerCase(), []);
  } else {
    appendMsg('user', escapeHtml(text));
    await sendAgentTask(text);
  }
}

// ============================================================
// Quick actions
// ============================================================
document.querySelectorAll('.action-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd  = btn.dataset.cmd;
    const type = btn.dataset.type;
    if (type === 'none') { appendMsg('user', `<code>${cmd}</code>`); sendCommand(cmd, []); return; }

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
fileInput.addEventListener('keydown', e => { if (e.key === 'Enter') runSubCmd(); });

function runSubCmd() {
  if (!state.pendingCmd) return;
  const { cmd } = state.pendingCmd;
  const file    = fileInput.value.trim();
  const desc    = descInput.value.trim();
  appendMsg('user', `<code>${escapeHtml(file ? `${cmd} ${file}` : cmd)}</code>`);
  subInputs.classList.add('hidden');
  fileInput.value = '';
  descInput.value = '';
  state.pendingCmd = null;
  sendCommand(cmd, file ? [file] : [], desc ? { description: desc } : {});
}

subCancelBtn.addEventListener('click', () => { subInputs.classList.add('hidden'); state.pendingCmd = null; });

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
  state.conversationHistory = [];
  await loadStatus();
  await loadFileTree();
  applyRootBtn.textContent = '✓ Appliqué';
  setTimeout(() => { applyRootBtn.textContent = 'Appliquer'; }, 2000);
});

// ============================================================
// Sélecteur modèle
// ============================================================
async function loadModels() {
  try {
    const data = await apiFetch('/api/models').then(r => r.json());
    if (!data.ok || !modelSelect) return;
    modelSelect.innerHTML = '';
    const current = localStorage.getItem('codapp_model') || '';
    for (const m of data.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = (m.name || m.id) + (m.size ? ` — ${m.size}` : '');
      if (m.id === current) opt.selected = true;
      modelSelect.appendChild(opt);
    }
    if (modelInfo) {
      const icon = data.provider === 'ollama' ? '🟢 Ollama (local, gratuit, illimité)' : '🔵 Mistral API';
      modelInfo.innerHTML = `<span class="provider-badge">${icon}</span>`;
      if (data.error) modelInfo.innerHTML += `<span class="provider-error"> — ${escapeHtml(data.error)}</span>`;
    }
  } catch { /* ignore */ }
}

applyModelBtn?.addEventListener('click', () => {
  const model = modelSelect?.value;
  if (!model) return;
  localStorage.setItem('codapp_model', model);
  apiFetch('/api/set-model', {
    method: 'POST',
    body: JSON.stringify({ model }),
  }).catch(() => {});
  state.conversationHistory = []; // reset contexte
  applyModelBtn.textContent = '✓ Appliqué';
  setTimeout(() => { applyModelBtn.textContent = 'Appliquer'; }, 2000);
});

// ============================================================
// Clavier
// ============================================================
sendBtn.addEventListener('click', handleSend);

userInput.addEventListener('keydown', e => {
  // Envoi
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); return; }

  // Navigation historique ↑↓
  if (e.key === 'ArrowUp' && !e.shiftKey) {
    e.preventDefault();
    if (state.inputHistoryIdx === -1) state.inputDraft = userInput.value;
    const len = state.inputHistory.length;
    if (len === 0) return;
    state.inputHistoryIdx = Math.min(state.inputHistoryIdx + 1, len - 1);
    userInput.value = state.inputHistory[len - 1 - state.inputHistoryIdx];
    autoResize();
    return;
  }
  if (e.key === 'ArrowDown' && !e.shiftKey) {
    e.preventDefault();
    if (state.inputHistoryIdx <= 0) {
      state.inputHistoryIdx = -1;
      userInput.value = state.inputDraft;
    } else {
      state.inputHistoryIdx--;
      userInput.value = state.inputHistory[state.inputHistory.length - 1 - state.inputHistoryIdx];
    }
    autoResize();
    return;
  }
  // Échap : annuler
  if (e.key === 'Escape') hideAutocomplete();
});

function autoResize() {
  userInput.style.height = 'auto';
  userInput.style.height = Math.min(userInput.scrollHeight, 160) + 'px';
}

// ============================================================
// Auth UI — affichage utilisateur + déconnexion
// ============================================================
const topbarUser = $('topbar-user');
const logoutBtn  = $('logout-btn');

if (topbarUser) {
  const username = localStorage.getItem('codapp_username');
  if (username) topbarUser.textContent = `@${username}`;
}

if (logoutBtn) {
  logoutBtn.addEventListener('click', async () => {
    const token = localStorage.getItem('codapp_auth_token');
    try {
      await fetch('/auth/logout', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
    } catch { /* ignore */ }
    localStorage.removeItem('codapp_auth_token');
    localStorage.removeItem('codapp_username');
    window.location.href = '/login.html';
  });
}

// ============================================================
// Clear / Export / Refresh
// ============================================================
clearChatBtn.addEventListener('click', () => {
  localStorage.removeItem(HISTORY_KEY);
  state.conversationHistory = [];
  chat.innerHTML = WELCOME_HTML;
  bindExampleClicks();
});

refreshTree.addEventListener('click', loadFileTree);

// Bouton Export (ajouté dynamiquement dans le topbar)
const exportBtn = document.createElement('button');
exportBtn.className = 'icon-btn';
exportBtn.title     = 'Exporter en Markdown';
exportBtn.textContent = '⬇';
exportBtn.addEventListener('click', exportToMarkdown);
$('topbar').querySelector('.topbar-actions').prepend(exportBtn);

// ============================================================
// Format helpers
// ============================================================
function formatContent(text) {
  if (!text) return '';
  let html = escapeHtml(String(text));
  // Code blocks — class pour Prism
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const cls = lang ? `language-${lang}` : 'language-text';
    return `<pre><code class="${cls}">${code.trim()}</code></pre>`;
  });
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm,  '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm,   '<h1>$1</h1>');
  html = html.replace(/^---$/gm, '<hr>');
  html = html.replace(/^[*-] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*?<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
  html = html.replace(/\n(?!<[/]?(ul|ol|li|h[1-3]|pre|hr))/g, '<br>');
  return html;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function agentEmoji(name) {
  const m = { analyzer:'🔎',generator:'✨',debugger:'🐛',optimizer:'🚀',tester:'🧪',filemanager:'📁',orchestrator:'⚡' };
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
  const parts = p.replace(/\\/g,'/').split('/');
  return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : p;
}

// ============================================================
// Welcome HTML
// ============================================================
const WELCOME_HTML = `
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

function bindExampleClicks() {
  chat.querySelectorAll('.cmd-examples code').forEach(code => {
    code.addEventListener('click', () => {
      userInput.value = code.textContent;
      userInput.focus();
      autoResize();
    });
  });
}

// ============================================================
// Init
// ============================================================
connectWS();
loadStatus();
loadFileTree();
loadModels();
restoreChatHistory();
if (!chat.querySelector('.msg')) {
  chat.innerHTML = WELCOME_HTML;
}
bindExampleClicks();
