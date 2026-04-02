import config from '../config/default.js';

export class LLMClient {
  constructor(options = {}) {
    this.provider = options.provider || config.llm.provider;
    this.model = options.model || config.llm.model;
    this.apiKey = options.apiKey || config.llm.apiKey;
    this.baseUrl = options.baseUrl || config.llm.baseUrl;
    this.maxTokens = options.maxTokens || config.llm.maxTokens;
    this.temperature = options.temperature ?? config.llm.temperature;
  }

  async chat(messages, options = {}) {
    if (!this.apiKey) {
      throw new Error(
        'Cle API manquante. Definissez MISTRAL_API_KEY dans votre environnement.'
      );
    }

    const body = {
      model: options.model || this.model,
      messages,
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
      throw new Error(`Erreur LLM (${response.status}): ${error}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';

    return {
      content,
      model: data.model,
      usage: data.usage,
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
}
