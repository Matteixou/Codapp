/* ============================================================
   Codapp — Auth client-side logic
   Gère login.html et register.html
   Token stocké dans localStorage : codapp_auth_token
   ============================================================ */

const TOKEN_KEY    = 'codapp_auth_token';
const USERNAME_KEY = 'codapp_username';

// ── Helpers ────────────────────────────────────────────────────

function getToken()    { return localStorage.getItem(TOKEN_KEY); }
function getUsername() { return localStorage.getItem(USERNAME_KEY); }
function saveSession(token, username) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USERNAME_KEY, username);
}
function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USERNAME_KEY);
}

// Redirige vers login si pas de token
function requireAuth() {
  if (!getToken()) {
    window.location.href = '/login.html';
    return false;
  }
  return true;
}

// Redirige vers l'app si déjà connecté
function redirectIfLoggedIn() {
  if (getToken()) window.location.href = '/';
}

// ── Alert ──────────────────────────────────────────────────────

function showAlert(msg, type = 'error') {
  const el    = document.getElementById('alert');
  const msgEl = document.getElementById('alert-msg');
  const icon  = document.getElementById('alert-icon');
  if (!el || !msgEl) return;
  el.className = `auth-alert ${type} show`;
  msgEl.textContent = msg;
  if (icon) icon.textContent = type === 'error' ? '✕' : '✓';
}
function hideAlert() {
  const el = document.getElementById('alert');
  if (el) el.classList.remove('show');
}

// ── Toggle visibilité mot de passe ─────────────────────────────

function setupTogglePassword(btnId, inputId) {
  const btn   = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return;

  let visible = false;
  btn.addEventListener('click', () => {
    visible = !visible;
    input.type = visible ? 'text' : 'password';
    btn.innerHTML = visible
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px">
           <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"></path>
           <line x1="1" y1="1" x2="23" y2="23"></line>
         </svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px">
           <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
           <circle cx="12" cy="12" r="3"></circle>
         </svg>`;
  });
}

// ── Force du mot de passe ────────────────────────────────────────

function calcPasswordStrength(pw) {
  let score = 0;
  if (pw.length >= 6)  score++;
  if (pw.length >= 10) score++;
  if (/[A-Z]/.test(pw) || /[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return score; // 0-4
}

function setupStrengthMeter() {
  const pw      = document.getElementById('password');
  const bar     = document.getElementById('strength-bar');
  const label   = document.getElementById('strength-label');
  if (!pw || !bar || !label) return;

  const labels = ['Min 6 caractères', 'Faible', 'Moyen', 'Bon', 'Fort ✓'];

  pw.addEventListener('input', () => {
    const score = calcPasswordStrength(pw.value);
    bar.className = `password-strength strength-${score}`;
    label.textContent = labels[score];
  });
}

// ── Spinner bouton ──────────────────────────────────────────────

function setLoading(btn, loading) {
  if (loading) {
    btn.classList.add('loading');
    btn.disabled = true;
  } else {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

// ── POST helper ────────────────────────────────────────────────

async function apiPost(path, body) {
  const res = await fetch(path, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });
  return res.json();
}

// ============================================================
// Page LOGIN
// ============================================================
function initLoginPage() {
  redirectIfLoggedIn();

  setupTogglePassword('toggle-pw', 'password');

  const form = document.getElementById('login-form');
  const btn  = document.getElementById('submit-btn');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;

    if (!username || !password) {
      showAlert('Veuillez remplir tous les champs.');
      return;
    }

    setLoading(btn, true);

    try {
      const data = await apiPost('/auth/login', { username, password });

      if (data.ok) {
        saveSession(data.token, data.username);
        window.location.href = '/';
      } else {
        showAlert(data.error || 'Erreur de connexion.');
      }
    } catch {
      showAlert('Impossible de contacter le serveur. Réessayez.');
    } finally {
      setLoading(btn, false);
    }
  });

  // Focus auto
  const usernameInput = document.getElementById('username');
  if (usernameInput) usernameInput.focus();
}

// ============================================================
// Page REGISTER
// ============================================================
function initRegisterPage() {
  redirectIfLoggedIn();

  setupTogglePassword('toggle-pw', 'password');
  setupTogglePassword('toggle-confirm', 'confirm');
  setupStrengthMeter();

  const form = document.getElementById('register-form');
  const btn  = document.getElementById('submit-btn');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    const confirm  = document.getElementById('confirm').value;

    if (!username || !password || !confirm) {
      showAlert('Veuillez remplir tous les champs.');
      return;
    }
    if (password !== confirm) {
      showAlert('Les mots de passe ne correspondent pas.');
      document.getElementById('confirm').classList.add('error');
      return;
    }
    if (password.length < 6) {
      showAlert('Le mot de passe doit faire au moins 6 caractères.');
      return;
    }

    setLoading(btn, true);

    try {
      const data = await apiPost('/auth/register', { username, password });

      if (data.ok) {
        // Inscription réussie → connexion automatique
        const loginData = await apiPost('/auth/login', { username, password });
        if (loginData.ok) {
          saveSession(loginData.token, loginData.username);
          window.location.href = '/';
        } else {
          // Fallback : redirection vers login
          showAlert('Compte créé ! Connectez-vous.', 'success');
          setTimeout(() => window.location.href = '/login.html', 1500);
        }
      } else {
        showAlert(data.error || 'Erreur lors de l\'inscription.');
      }
    } catch {
      showAlert('Impossible de contacter le serveur. Réessayez.');
    } finally {
      setLoading(btn, false);
    }
  });

  // Supprimer le style error à la saisie
  const confirmInput = document.getElementById('confirm');
  if (confirmInput) {
    confirmInput.addEventListener('input', () => confirmInput.classList.remove('error'));
  }

  // Focus auto
  const usernameInput = document.getElementById('username');
  if (usernameInput) usernameInput.focus();
}

// ── Export token pour app.js ────────────────────────────────────
// (utilisé via window.codappAuth dans app.js)
window.codappAuth = {
  getToken,
  getUsername,
  clearSession,
  requireAuth,
};
