import { BaseAgent } from './baseAgent.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export class GeneratorAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('Generator', llmClient, tools);
    this.systemPrompt = this._loadPrompt();
  }

  _loadPrompt() {
    try {
      return readFileSync(
        join(import.meta.dirname, '..', 'prompts', 'generator.txt'),
        'utf-8'
      );
    } catch {
      return `Tu es un expert en generation de code. Tu ecris du code propre, bien structure, avec des noms explicites. Tu respectes les conventions du projet. Tu retournes uniquement le code, sans explication, sauf si on te le demande. Reponds toujours en francais pour les commentaires.`;
    }
  }

  async execute(task) {
    try {
      const { action, description, context } = task;

      if (action === 'create') {
        return await this.generateCode(description, context);
      }
      if (action === 'refactor') {
        return await this.refactorCode(task.target, description);
      }

      return this.failed(`Action inconnue : ${action}`);
    } catch (err) {
      return this.failed(err);
    }
  }

  async generateCode(description, context = '') {
    const prompt = `Genere le code suivant:

Description: ${description}

${context ? `Contexte du projet:\n${context}` : ''}

Retourne le code complet dans un bloc \`\`\`. Indique aussi le nom de fichier suggere.`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    // Extraire le code du bloc ```
    const codeMatch = response.content.match(/```[\w]*\n([\s\S]*?)```/);
    const code = codeMatch ? codeMatch[1].trim() : response.content;

    // Extraire le nom de fichier suggere
    const fileMatch = response.content.match(/fichier\s*:?\s*`?([^\s`\n]+)`?/i);
    const suggestedFile = fileMatch ? fileMatch[1] : null;

    return this.success({
      type: 'generation',
      description,
      code,
      suggestedFile,
      fullResponse: response.content,
      usage: response.usage,
    });
  }

  async refactorCode(filePath, instructions) {
    const file = await this.tools.fs.readFile(filePath);

    const prompt = `Refactorise ce code:

Fichier: ${file.relativePath}

\`\`\`
${file.content}
\`\`\`

Instructions: ${instructions}

Retourne le code refactorise complet dans un bloc \`\`\`.`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    const codeMatch = response.content.match(/```[\w]*\n([\s\S]*?)```/);
    const code = codeMatch ? codeMatch[1].trim() : response.content;

    return this.success({
      type: 'refactor',
      file: file.relativePath,
      originalSize: file.size,
      newCode: code,
      fullResponse: response.content,
      usage: response.usage,
    });
  }
}
