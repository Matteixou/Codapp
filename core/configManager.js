import { readFile, writeFile, mkdir } from 'fs/promises';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// Fichier de config global : ~/.codapp/config.json
const GLOBAL_CONFIG_DIR = join(homedir(), '.codapp');
const GLOBAL_CONFIG_FILE = join(GLOBAL_CONFIG_DIR, 'config.json');

// Charge le .env du projet courant (sans dependance externe)
function loadDotEnv(projectRoot) {
  const root = projectRoot || process.cwd();
  const envFile = join(root, '.env');
  if (!existsSync(envFile)) return;

  try {
    const content = readFileSync(envFile, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx < 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // silencieux
  }
}

async function loadGlobalConfig() {
  try {
    if (existsSync(GLOBAL_CONFIG_FILE)) {
      const raw = await readFile(GLOBAL_CONFIG_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch {
    // silencieux
  }
  return {};
}

async function saveGlobalConfig(config) {
  if (!existsSync(GLOBAL_CONFIG_DIR)) {
    await mkdir(GLOBAL_CONFIG_DIR, { recursive: true });
  }
  await writeFile(GLOBAL_CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
}

// Résout la clé API en cherchant dans cet ordre :
// 1. Variable d'environnement MISTRAL_API_KEY
// 2. .env du projet courant
// 3. Config globale ~/.codapp/config.json
async function resolveApiKey(projectRoot) {
  // 1. Env déjà défini
  if (process.env.MISTRAL_API_KEY) return process.env.MISTRAL_API_KEY;

  // 2. .env projet
  loadDotEnv(projectRoot);
  if (process.env.MISTRAL_API_KEY) return process.env.MISTRAL_API_KEY;

  // 3. Config globale
  const config = await loadGlobalConfig();
  if (config.apiKey) {
    process.env.MISTRAL_API_KEY = config.apiKey;
    return config.apiKey;
  }

  return null;
}

async function resolveModel(projectRoot) {
  if (process.env.CODAPP_MODEL) return process.env.CODAPP_MODEL;
  loadDotEnv(projectRoot);
  if (process.env.CODAPP_MODEL) return process.env.CODAPP_MODEL;
  const config = await loadGlobalConfig();
  return config.model || 'mistral-small-latest';
}

export {
  loadDotEnv,
  loadGlobalConfig,
  saveGlobalConfig,
  resolveApiKey,
  resolveModel,
  GLOBAL_CONFIG_FILE,
  GLOBAL_CONFIG_DIR,
};
