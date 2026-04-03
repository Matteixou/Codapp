/**
 * Profils de modèles — paramètres optimaux par famille de modèle
 *
 * Chaque profil définit :
 *  - temperature  : créativité (bas = précis, haut = créatif)
 *  - top_p        : diversité des tokens
 *  - num_ctx      : taille de la fenêtre de contexte (Ollama uniquement)
 *  - maxIterations: iterations max pour l'AgentLoop
 *  - retryOnBadJson: réessayer si le JSON est malformé
 *  - systemStyle  : style de prompt système ('structured' | 'natural')
 *  - thinkingHint : ajouter "Réfléchis étape par étape" pour les petits modèles
 */

export const MODEL_PROFILES = {
  // --- Qwen2.5 Coder (recommandé avec Ollama 16 Go) ---
  'qwen2.5-coder': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 10,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: true,
    strengths: ['code', 'refactor', 'debug'],
  },
  'qwen2.5-coder:7b': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 10,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: true,
    strengths: ['code', 'refactor', 'debug'],
  },
  'qwen2.5-coder:14b': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 12,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: false,
    strengths: ['code', 'architecture', 'refactor', 'debug'],
  },

  // --- Mistral / Mixtral (API Mistral ou Ollama) ---
  'mistral': {
    temperature: 0.3,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 15,
    retryOnBadJson: true,
    systemStyle: 'natural',
    thinkingHint: false,
    strengths: ['general', 'code', 'explanation'],
  },
  'mistral-small-latest': {
    temperature: 0.3,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 15,
    retryOnBadJson: true,
    systemStyle: 'natural',
    thinkingHint: false,
    strengths: ['general', 'code', 'explanation'],
  },

  // --- Llama 3 (Ollama ou Groq) ---
  'llama3': {
    temperature: 0.2,
    top_p: 0.9,
    num_ctx: 8192,
    maxIterations: 10,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: true,
    strengths: ['general', 'explanation'],
  },
  'llama3.1': {
    temperature: 0.2,
    top_p: 0.9,
    num_ctx: 32768,
    maxIterations: 12,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: false,
    strengths: ['general', 'code', 'explanation'],
  },
  'llama3.3': {
    temperature: 0.2,
    top_p: 0.9,
    num_ctx: 32768,
    maxIterations: 15,
    retryOnBadJson: false,
    systemStyle: 'natural',
    thinkingHint: false,
    strengths: ['general', 'code', 'architecture'],
  },

  // --- DeepSeek Coder (excellent pour le code) ---
  'deepseek-coder': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 16384,
    maxIterations: 10,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: true,
    strengths: ['code', 'debug', 'refactor'],
  },
  'deepseek-coder-v2': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 12,
    retryOnBadJson: true,
    systemStyle: 'structured',
    thinkingHint: false,
    strengths: ['code', 'debug', 'refactor', 'architecture'],
  },

  // --- Codestral (Mistral, spécialisé code) ---
  'codestral-latest': {
    temperature: 0.1,
    top_p: 0.95,
    num_ctx: 32768,
    maxIterations: 15,
    retryOnBadJson: false,
    systemStyle: 'natural',
    thinkingHint: false,
    strengths: ['code', 'completion', 'refactor'],
  },
};

// Profil par défaut si le modèle est inconnu
const DEFAULT_PROFILE = {
  temperature: 0.3,
  top_p: 0.95,
  num_ctx: 16384,
  maxIterations: 12,
  retryOnBadJson: true,
  systemStyle: 'natural',
  thinkingHint: false,
  strengths: ['general'],
};

/**
 * Résout le profil d'un modèle donné.
 * Supporte les noms partiels (ex: "qwen2.5-coder:7b-instruct" → profil "qwen2.5-coder:7b")
 */
export function resolveProfile(modelName = '') {
  const name = modelName.toLowerCase();

  // Match exact
  if (MODEL_PROFILES[name]) return { ...MODEL_PROFILES[name], model: modelName };

  // Match partiel (préfixe)
  for (const [key, profile] of Object.entries(MODEL_PROFILES)) {
    if (name.startsWith(key) || key.startsWith(name.split(':')[0])) {
      return { ...profile, model: modelName };
    }
  }

  return { ...DEFAULT_PROFILE, model: modelName };
}

/**
 * Retourne true si le modèle est servi par Ollama (baseUrl locale)
 */
export function isOllama(baseUrl = '') {
  return baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1') || baseUrl.includes('ollama');
}
