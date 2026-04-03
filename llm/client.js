import config from '../config/default.js';

export class LLMClient {
  constructor(options = {}) {
    this.provider = options.provider || config.llm.provider;
    this.model = options.model || process.env.CODAPP_MODEL || config.llm.model;
    this.apiKey = options.apiKey || process.env.MISTRAL_API_KEY || config.llm.apiKey;
    this.baseUrl = options.baseUrl || config.llm.baseUrl;
    this.maxTokens = options.maxTokens || config.llm.maxTokens;
    this.temperature = options.temperature ?? config.llm.temperature;
  }

  async chat(messages, options = {}) {
    if (!this.apiKey) {
      throw new Error(
        'Cle API manquante.\n' +
        '  Option 1 : codapp config --key VOTRE_CLE\n' +
        '  Option 2 : export MISTRAL_API_KEY=votre_cle\n' +
        '  Option 3 : ajoutez MISTRAL_API_KEY=votre_cle dans un fichier .env'
      );
    }

    const body = {
      model: options.model || this.model,
      messages,
      max_tokens: options.maxTokens || this.maxTokens,
      temperature: options.temperature ?? this.temperature,
    };

    const startTime = Date.now();
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Erreur LLM (${response.status}): ${error}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    const durationMs = Date.now() - startTime;

    return {
      content,
      model: data.model,
      usage: data.usage,
      durationMs,
    };
  }

  // Envoie un prompt simple et retourne le texte
  async ask(prompt, systemPrompt = '') {
    const messages = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });
    return this.chat(messages);
  }

  // Envoie un prompt avec historique de conversation
  async chatWithHistory(history, userMessage, systemPrompt = '') {
    const messages = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push(...history);
    messages.push({ role: 'user', content: userMessage });
    return this.chat(messages);
  }

  // Générateur async — yield un token à la fois (streaming SSE Mistral)
  async *stream(messages, options = {}) {
    if (!this.apiKey) throw new Error('Cle API manquante.');

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: options.model || this.model,
        messages,
        max_tokens: options.maxTokens || this.maxTokens,
        temperature: options.temperature ?? this.temperature,
        stream: true,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Erreur LLM stream (${response.status}): ${error}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // conserver la ligne incomplète

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') return;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch { /* ligne malformée, ignorer */ }
      }
    }
  }

  // Tool calling (function calling) — retourne contenu + appels d'outils
  async chatWithTools(messages, tools, options = {}) {
    if (!this.apiKey) throw new Error('Cle API manquante.');

    const body = {
      model: options.model || this.model,
      messages,
      tools,
      tool_choice: 'auto',
      max_tokens: options.maxTokens || this.maxTokens,
      temperature: options.temperature ?? this.temperature,
    };

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Erreur LLM tools (${response.status}): ${error}`);
    }

    const data = await response.json();
    const message = data.choices?.[0]?.message || {};

    return {
      content: message.content || '',
      toolCalls: message.tool_calls || [],
      finishReason: data.choices?.[0]?.finish_reason,
      model: data.model,
      usage: data.usage,
    };
  }
}
