// Classe de base pour tous les agents Codapp
// Chaque agent retourne un resultat au format JSON strict

export class BaseAgent {
  constructor(name, llmClient, tools = {}) {
    this.name = name;
    this.llm = llmClient;
    this.tools = tools;
  }

  // Chaque agent doit implementer cette methode
  async execute(task) {
    throw new Error(`L'agent ${this.name} n'a pas implemente execute()`);
  }

  // Format de reponse standardise pour l'orchestrateur
  success(data) {
    return {
      agent: this.name,
      status: 'SUCCESS',
      timestamp: Date.now(),
      data,
    };
  }

  failed(error) {
    return {
      agent: this.name,
      status: 'FAILED',
      timestamp: Date.now(),
      error: typeof error === 'string' ? error : error.message,
    };
  }

  retry(reason) {
    return {
      agent: this.name,
      status: 'RETRY',
      timestamp: Date.now(),
      reason,
    };
  }
}
