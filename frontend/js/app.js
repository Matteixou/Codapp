/* ============================================================
   Codapp Web — Main App Logic
   ============================================================ */

// ---- State ----
const state = {
  ws: null,
  connected: false,
  thinking: false,
  projectRoot: '',
  selectedFile: null,
  pendingCmd: null, // { cmd, type }
};

// ---- DOM refs ----
const $ = (id) => document.getElementById(id);
const chat        = $('chat');
const userInput   = $('user-input');
const sendBtn     = $('send-btn');
const subInputs   = $('sub-inputs');
const subCmdLabel = $('sub-cmd-label');
const fileInput   = $('file-input');
const descInput   = $('desc-input');
const subRunBtn   = $('sub-run-btn');
const subCancelBtn= $('sub-cancel-btn');
const statusDot   = $('status-dot');
const rootLabel   = $('root-label');
const memShort    = $('mem-short');
const memLong     = $('mem-long');
const memIndex    = $('mem-index');
const fileTree    = $('file-tree');
const configPanel = $('config-panel');
const configToggle= $('config-toggle');
const apiKeyInput = $('api-key-input');
const rootInput   = $('root-input');
const saveConfigBtn = $('save-config-btn');
const applyRootBtn  = $('apply-root-btn');
const agentLabel  = $('current-agent-label');
const clearChatBtn= $('clear-chat-btn');
const refreshTree = $('refresh-tree');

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
    // Reconnect after 3s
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
  } catch { /* server may not be ready */ }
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
  // If we're in sub-input mode for a file command, fill it
  if (subInputs.classList.contains('hidden') === false) {
    fileInput.value = path;
  }
}

// ============================================================
// Chat rendering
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

  // Add copy buttons to code blocks
  bubble.querySelectorAll('pre').forEach(pre => {
    const wrapper = document.createElement('div');
    const header2 = document.createElement('div');
    header2.className = 'code-block-header';
    const lang = pre.querySelector('code')?.className?.replace('language-', '') || 'code';
    header2.innerHTML = `<span>${lang}</span><button class="copy-btn">Copier</button>`;
    header2.querySelector('.copy-btn').onclick = () => {
      navigator.clipboard.writeText(pre.textContent.trim());
      header2.querySelector('.copy-btn').textContent = '✓ Copié';
      setTimeout(() => { header2.querySelector('.copy-btn').textContent = 'Copier'; }, 2000);
    };
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(header2);
    wrapper.appendChild(pre.cloneNode(true));
    pre.remove();
  });

  div.appendChild(header);
  div.appendChild(bubble);
  chat.appendChild(div);
  scrollToBottom();
  return div;
}

function appendThinking(command) {
  removeWelcome();
  const div = document.createElement('div');
  div.className = 'msg msg-agent thinking-msg';
  div.id = 'thinking-indicator';
  div.innerHTML = `
    <div class="msg-header"><span>Codapp</span></div>
    <div class="msg-bubble">
      <span class="thinking-dots">
        <span>●</span><span>●</span><span>●</span>
      </span>
      <span style="font-size:12px;color:var(--text-muted);margin-left:8px">${command}…</span>
    </div>`;
  chat.appendChild(div);
  scrollToBottom();
  return div;
}

function removeThinking() {
  const el = $('thinking-indicator');
  if (el) el.remove();
}

function scrollToBottom() {
  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
}

// ============================================================
// Result rendering
// ============================================================
function renderResult(result) {
  if (!result) return 'Aucun résultat';
  if (result.status === 'FAILED') {
    return `<span class="msg-status error">✗ Erreur : ${escapeHtml(result.error || 'Inconnu')}</span>`;
  }

  const data = result.data;
  if (!data) return `<span class="msg-status success">✓ Succès</span>`;

  switch (data.type) {
    case 'explain':
    case 'analysis':
    case 'refactor':
    case 'fix':
    case 'diagnose':
    case 'generate':
    case 'optimize':
    case 'audit':
    case 'complexity':
      return formatContent(data.content || data.response || JSON.stringify(data, null, 2));

    case 'chat':
      return formatContent(data.response || '');

    case 'index':
      return `<span class="msg-status success">✓ Projet indexé</span>
        <pre>${escapeHtml(JSON.stringify(data.stats, null, 2))}</pre>
        ${data.summary ? `<pre>${escapeHtml(data.summary)}</pre>` : ''}`;

    case 'search':
      return renderSearch(data);

    case 'files':
    case 'scan':
      return `<pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>`;

    case 'test':
    case 'tests':
      return formatContent(data.content || data.tests || JSON.stringify(data));

    case 'run':
      return `<pre>${escapeHtml(data.stdout || '')}${data.stderr ? '\n[stderr]\n' + data.stderr : ''}</pre>`;

    case 'apply':
      return `<span class="msg-status success">✓ Fichier écrit : <code>${escapeHtml(data.file)}</code></span>`;

    case 'dry-run':
      return `<span class="msg-status info">🔵 DRY RUN — ${escapeHtml(data.message)}</span>`;

    case 'plan':
      return renderPlan(data);

    case 'pipeline':
      return `<span class="msg-status success">✓ Pipeline terminé (${data.stepsCompleted} étapes)</span>`;

    default:
      return formatContent(JSON.stringify(data, null, 2));
  }
}

function renderSearch(data) {
  let html = `<div style="margin-bottom:8px;color:var(--text-muted);font-size:12px">Résultats pour <code>${escapeHtml(data.query)}</code></div>`;
  if (!data.codeMatches?.length && !data.indexMatches?.length) {
    return html + '<span style="color:var(--text-muted)">Aucun résultat trouvé</span>';
  }
  if (data.codeMatches?.length) {
    html += `<strong>${data.codeMatches.length} correspondance(s) dans le code</strong><br>`;
    for (const m of data.codeMatches.slice(0, 5)) {
      html += `<pre>${escapeHtml(m.file + ':' + (m.line || '') + '\n' + (m.content || ''))}</pre>`;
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
  html += '</ol>';
  return html;
}

// ============================================================
// Format helpers
// ============================================================
function formatContent(text) {
  if (!text) return '';
  // Escape first, then convert markdown-ish patterns
  let html = escapeHtml(String(text));
  // Code blocks
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code class="language-${lang || 'text'}">${code.trim()}</code></pre>`
  );
  // Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // Headers
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  // HR
  html = html.replace(/^---$/gm, '<hr>');
  // Bullet lists
  html = html.replace(/^[*-] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
  // Numbered lists
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
  // Line breaks (only outside block elements)
  html = html.replace(/\n(?!<[\/]?(ul|ol|li|h[123]|pre|hr))/g, '<br>');
  return html;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function agentEmoji(name) {
  const map = {
    analyzer: '🔎', generator: '✨', debugger: '🐛',
    optimizer: '🚀', tester: '🧪', filemanager: '📁',
    orchestrator: '⚡',
  };
  return map[name?.toLowerCase()] || '🤖';
}

function fileIcon(name) {
  if (name.endsWith('.js') || name.endsWith('.mjs')) return '📜';
  if (name.endsWith('.json'))  return '🔧';
  if (name.endsWith('.md'))    return '📄';
  if (name.endsWith('.css'))   return '🎨';
  if (name.endsWith('.html'))  return '🌐';
  if (name.endsWith('.ts'))    return '📘';
  if (name.endsWith('.py'))    return '🐍';
  if (name.endsWith('.env') || name.includes('.env')) return '🔑';
  return '📃';
}

function shortPath(p) {
  const parts = p.replace(/\\/g, '/').split('/');
  return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : p;
}

// ============================================================
// Send command
// ============================================================
async function sendCommand(command, args = [], options = {}) {
  if (state.thinking) return;
  state.thinking = true;
  sendBtn.disabled = true;

  const thinking = appendThinking(command);

  try {
    const res = await apiCommand(command, args, options);
    removeThinking();
    const agentName = res.result?.agent || 'Orchestrator';
    appendMsg('agent', renderResult(res.result), agentName);
    loadStatus();
  } catch (err) {
    removeThinking();
    appendMsg('agent', `<span class="msg-status error">✗ Erreur réseau : ${escapeHtml(err.message)}</span>`);
  } finally {
    state.thinking = false;
    sendBtn.disabled = false;
  }
}

async function handleSend() {
  const text = userInput.value.trim();
  if (!text || state.thinking) return;

  userInput.value = '';
  autoResize();
  appendMsg('user', escapeHtml(text));

  // Parse "command arg1 arg2" pattern
  const parts = text.match(/^(\w+)\s+(.+)$/) || [];
  const knownCmds = ['explain','scan','create','refactor','fix','diagnose','read','run','index',
                     'search','plan','watch','test','runtest','optimize','audit','complexity','ask'];

  if (parts.length && knownCmds.includes(parts[1])) {
    await sendCommand(parts[1], [parts[2]]);
  } else if (knownCmds.includes(text)) {
    await sendCommand(text, []);
  } else {
    await sendCommand('ask', [text]);
  }
}

// ============================================================
// Quick action buttons
// ============================================================
document.querySelectorAll('.action-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd = btn.dataset.cmd;
    const type = btn.dataset.type;

    if (type === 'none') {
      // Run immediately (e.g. index)
      appendMsg('user', `<code>${cmd}</code>`);
      sendCommand(cmd, []);
      return;
    }

    // Show sub-inputs
    subCmdLabel.textContent = cmd;
    subInputs.classList.remove('hidden');
    fileInput.classList.remove('hidden');
    fileInput.value = state.selectedFile || '';

    if (type === 'create') {
      fileInput.placeholder = 'Nom du fichier (ex: utils/helpers.js)';
      descInput.classList.remove('hidden');
      descInput.placeholder = 'Description du fichier à créer…';
    } else if (type === 'dir') {
      fileInput.placeholder = 'Dossier (ex: src/) ou laissez vide pour tout le projet';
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
  const { cmd, type } = state.pendingCmd;
  const file = fileInput.value.trim();
  const desc = descInput.value.trim();
  const args = file ? [file] : [];
  const options = desc ? { description: desc } : {};

  const label = file ? `${cmd} ${file}` : cmd;
  appendMsg('user', `<code>${escapeHtml(label)}</code>`);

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
configToggle.addEventListener('click', () => {
  configPanel.classList.toggle('hidden');
});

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
  // Clear orchestrator cache when root changes
  state.projectRoot = root;
  orchestrators?.clear?.();
  await loadStatus();
  await loadFileTree();
  applyRootBtn.textContent = '✓ Appliqué';
  setTimeout(() => { applyRootBtn.textContent = 'Appliquer'; }, 2000);
});

// ============================================================
// Keyboard shortcuts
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

// Click on example commands
document.querySelectorAll('.cmd-examples code').forEach(code => {
  code.addEventListener('click', () => {
    userInput.value = code.textContent;
    userInput.focus();
    autoResize();
  });
});

// Clear chat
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
  // Re-bind example clicks
  chat.querySelectorAll('.cmd-examples code').forEach(code => {
    code.addEventListener('click', () => {
      userInput.value = code.textContent;
      userInput.focus();
      autoResize();
    });
  });
});

// Refresh file tree
refreshTree.addEventListener('click', loadFileTree);

// ============================================================
// Init
// ============================================================
connectWS();
loadStatus();
loadFileTree();
