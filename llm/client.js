import config from '../config/default.js';
import { resolveProfile, isOllama } from '../core/modelProfiles.js';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 800;

export class LLMClient {
  constructor(options = {}) {
    this.provider    = options.provider || config.llm.provider;
    this.model       = options.model    || process.env.CODAPP_MODEL    || config.llm.model;
    this.apiKey      = options.apiKey   || process.env.MISTRAL_API_KEY || config.llm.apiKey;
    this.baseUrl     = options.baseUrl  || process.env.CODAPP_BASE_URL || config.llm.baseUrl;
    this.maxTokens   = options.maxTokens   || config.llm.maxTokens;

    // Résoudre le profil optimal pour ce modèle
    this.profile     = resolveProfile(this.model);
    this.temperature = options.temperature ?? this.profile.temperature;
    this.top_p       = options.top_p       ?? this.profile.top_p;
    this.ollama      = isOllama(this.baseUrl);
  }

  // ---- Construction des paramètres de base ----
  _baseParams(options = {}) {
    const params = {
      model:       options.model       || this.model,
      max_tokens:  options.maxTokens   || this.maxTokens,
      temperature: options.temperature ?? this.temperature,
      top_p:       options.top_p       ?? this.top_p,
    };
    // Ollama accepte num_ctx pour forcer la fenêtre de contexte
    if (this.ollama) {
      params.options = { num_ctx: this.profile.num_ctx || 32768 };
    }
    return params;
  }

  // ---- Headers HTTP ----
  _headers() {
    return {
      'Content-Type': 'application/json',
      // Ollama n'exige pas de clé réelle, mais accepte n'importe quelle valeur
      Authorization: `Bearer ${this.apiKey || 'ollama'}`,
    };
  }

  // ---- Retry helper ----
  async _fetchWithRetry(url, body, retries = MAX_RETRIES) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const err = await res.text();
          // Erreur 429 (rate limit) ou 503 (surcharge) → on réessaie
          if ((res.status === 429 || res.status >= 500) && attempt < retries) {
            await _sleep(RETRY_DELAY_MS * attempt);
            continue;
          }
          throw new Error(`Erreur LLM (${res.status}): ${err}`);
        }
        return res;
      } catch (err) {
        if (attempt === retries) throw err;
        await _sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  // ---- Appel standard ----
  async chat(messages, options = {}) {
    if (!this.apiKey && !this.ollama) {
      throw new Error(
        'Clé API manquante.\n' +
        '  Option 1 : codapp config --key VOTRE_CLE\n' +
        '  Option 2 : export MISTRAL_API_KEY=votre_cle\n' +
        '  Option 3 : Ollama → CODAPP_BASE_URL=http://localhost:11434/v1 dans .env'
      );
    }

    const body = {
      ...this._baseParams(options),
      messages,
    };

    const startTime = Date.now();
    const res = await this._fetchWithRetry(`${this.baseUrl}/chat/completions`, body);
    const data = await res.json();

    const content = data.choices?.[0]?.message?.content || '';
    return {
      content,
      model:     data.model,
      usage:     data.usage,
      durationMs: Date.now() - startTime,
    };
  }

  // ---- Prompt simple ----
  async ask(prompt, systemPrompt = '') {
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: prompt });
    return this.chat(messages);
  }

  // ---- Avec historique ----
  async chatWithHistory(history, userMessage, systemPrompt = '') {
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push(...history);
    messages.push({ role: 'user', content: userMessage });
    return this.chat(messages);
  }

  // ---- Streaming SSE (générateur async, token par token) ----
  async *stream(messages, options = {}) {
    const body = {
      ...this._baseParams(options),
      messages,
      stream: true,
    };

    const res = await this._fetchWithRetry(`${this.baseUrl}/chat/completions`, body);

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
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') return;
        try {
          const parsed = JSON.parse(raw);
          const delta  = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch { /* ligne incomplète */ }
      }
    }
  }

  // ---- Tool calling (function calling) ----
  async chatWithTools(messages, tools, options = {}) {
    const body = {
      ...this._baseParams(options),
      messages,
      tools,
      tool_choice: 'auto',
    };

    const res  = await this._fetchWithRetry(`${this.baseUrl}/chat/completions`, body);
    const data = await res.json();

    const message = data.choices?.[0]?.message || {};
    return {
      content:      message.content || '',
      toolCalls:    message.tool_calls || [],
      finishReason: data.choices?.[0]?.finish_reason,
      model:        data.model,
      usage:        data.usage,
    };
  }

  // ---- JSON garanti (retry si le modèle renvoie du texte malformé) ----
  async askJson(prompt, systemPrompt = '', retries = 3) {
    const sys = systemPrompt +
      '\n\nIMPORTANT : Réponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni après, sans markdown.';

    for (let i = 0; i < retries; i++) {
      const { content } = await this.ask(prompt, sys);
      const match = content.match(/\{[\s\S]*\}/);
      if (match) {
        try { return JSON.parse(match[0]); } catch { /* JSON invalide, réessai */ }
      }
      // Dernier essai : tenter de parser directement
      if (i === retries - 1) {
        try { return JSON.parse(content.trim()); } catch { /* abandonne */ }
      }
    }
    throw new Error('Le modèle n\'a pas produit de JSON valide après ' + retries + ' essais.');
  }

  // ---- Infos sur le modèle courant ----
  getProfile() {
    return { ...this.profile, baseUrl: this.baseUrl, ollama: this.ollama };
  }
}

function _sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
