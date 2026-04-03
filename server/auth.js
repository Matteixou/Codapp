/**
 * Codapp — Module d'authentification
 * Stockage : .codapp/users.json + .codapp/sessions.json
 * Hachage  : Node.js crypto (scrypt) — aucune dépendance externe
 */

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const DATA_DIR      = join(homedir(), '.codapp');
const USERS_FILE    = join(DATA_DIR, 'users.json');
const SESSIONS_FILE = join(DATA_DIR, 'sessions.json');

// Durée de vie d'une session : 30 jours
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// ────────────────────────────────────────────────────────────────
// Helpers fichiers
// ────────────────────────────────────────────────────────────────
async function ensureDataDir() {
  if (!existsSync(DATA_DIR)) await mkdir(DATA_DIR, { recursive: true });
}

async function readJson(file) {
  try {
    if (!existsSync(file)) return {};
    const raw = await readFile(file, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function writeJson(file, data) {
  await ensureDataDir();
  await writeFile(file, JSON.stringify(data, null, 2), 'utf-8');
}

// ────────────────────────────────────────────────────────────────
// Hachage mot de passe (scrypt)
// ────────────────────────────────────────────────────────────────
function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = randomBytes(16).toString('hex');
    scrypt(password, salt, 64, (err, derived) => {
      if (err) return reject(err);
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve, reject) => {
    const [salt, hash] = stored.split(':');
    if (!salt || !hash) return resolve(false);
    const hashBuf = Buffer.from(hash, 'hex');
    scrypt(password, salt, 64, (err, derived) => {
      if (err) return reject(err);
      try {
        resolve(timingSafeEqual(derived, hashBuf));
      } catch {
        resolve(false);
      }
    });
  });
}

// ────────────────────────────────────────────────────────────────
// Tokens de session
// ────────────────────────────────────────────────────────────────
function generateToken() {
  return randomBytes(32).toString('hex');
}

// ────────────────────────────────────────────────────────────────
// Register
// ────────────────────────────────────────────────────────────────
export async function register(username, password) {
  username = username.trim().toLowerCase();

  if (!username || username.length < 3) {
    return { ok: false, error: 'Le nom d\'utilisateur doit faire au moins 3 caractères' };
  }
  if (!/^[a-z0-9_.-]+$/.test(username)) {
    return { ok: false, error: 'Nom d\'utilisateur : lettres, chiffres, _ . - uniquement' };
  }
  if (!password || password.length < 6) {
    return { ok: false, error: 'Le mot de passe doit faire au moins 6 caractères' };
  }

  const users = await readJson(USERS_FILE);

  if (users[username]) {
    return { ok: false, error: 'Ce nom d\'utilisateur est déjà pris' };
  }

  users[username] = {
    username,
    passwordHash: await hashPassword(password),
    createdAt: new Date().toISOString(),
  };

  await writeJson(USERS_FILE, users);
  return { ok: true };
}

// ────────────────────────────────────────────────────────────────
// Login → retourne un token de session
// ────────────────────────────────────────────────────────────────
export async function login(username, password) {
  username = username.trim().toLowerCase();

  const users = await readJson(USERS_FILE);
  const user  = users[username];

  if (!user) {
    // Même message que mauvais mot de passe → pas d'énumération
    return { ok: false, error: 'Identifiants incorrects' };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return { ok: false, error: 'Identifiants incorrects' };
  }

  const token     = generateToken();
  const sessions  = await readJson(SESSIONS_FILE);
  sessions[token] = {
    username,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  };

  await writeJson(SESSIONS_FILE, sessions);
  return { ok: true, token, username };
}

// ────────────────────────────────────────────────────────────────
// Logout
// ────────────────────────────────────────────────────────────────
export async function logout(token) {
  const sessions = await readJson(SESSIONS_FILE);
  delete sessions[token];
  await writeJson(SESSIONS_FILE, sessions);
  return { ok: true };
}

// ────────────────────────────────────────────────────────────────
// Vérifier un token (middleware)
// ────────────────────────────────────────────────────────────────
export async function verifyToken(token) {
  if (!token) return null;
  const sessions = await readJson(SESSIONS_FILE);
  const session  = sessions[token];
  if (!session) return null;
  if (new Date(session.expiresAt) < new Date()) {
    // Session expirée — nettoyage
    delete sessions[token];
    await writeJson(SESSIONS_FILE, sessions);
    return null;
  }
  return session;
}

// ────────────────────────────────────────────────────────────────
// Middleware Express — protège les routes /api/*
// ────────────────────────────────────────────────────────────────
export function authMiddleware() {
  return async (req, res, next) => {
    // Extraire le token depuis Authorization: Bearer <token>
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    const session = await verifyToken(token);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Non authentifié' });
    }

    req.user = session;
    next();
  };
}

// ────────────────────────────────────────────────────────────────
// Compter les utilisateurs (pour savoir si inscription requise)
// ────────────────────────────────────────────────────────────────
export async function countUsers() {
  const users = await readJson(USERS_FILE);
  return Object.keys(users).length;
}
