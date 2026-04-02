import { BaseAgent } from './baseAgent.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export class AnalyzerAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('Analyzer', llmClient, tools);
    this.systemPrompt = this._loadPrompt();
  }

  _loadPrompt() {
    try {
      return readFileSync(
        join(import.meta.dirname, '..', 'prompts', 'analyzer.txt'),
        'utf-8'
      );
    } catch {
      return `Tu es un expert en analyse de code. Tu analyses le code source, identifies les dependances, la structure, les patterns utilises, et produis un resume clair et structure. Reponds toujours en francais.`;
    }
  }

  async execute(task) {
    try {
      const { action, target } = task;

      if (action === 'explain') {
        return await this.explainFile(target);
      }
      if (action === 'scan') {
        return await this.scanProject(target);
      }

      return this.failed(`Action inconnue : ${action}`);
    } catch (err) {
      return this.failed(err);
    }
  }

  async explainFile(filePath) {
    const file = await this.tools.fs.readFile(filePath);

    const prompt = `Analyse et explique ce fichier:

Fichier: ${file.relativePath}
Extension: ${file.extension}
Taille: ${file.size} octets

\`\`\`
${file.content}
\`\`\`

Donne:
1. Un resume de ce que fait ce fichier
2. Les fonctions/classes principales
3. Les dependances
4. Les points d'attention ou problemes potentiels`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    return this.success({
      type: 'explanation',
      file: file.relativePath,
      analysis: response.content,
      usage: response.usage,
    });
  }

  async scanProject(dirPath) {
    const files = await this.tools.fs.scanDirectory(dirPath);
    const structure = files
      .map((f) => `${f.type === 'directory' ? '📁' : '📄'} ${f.path}`)
      .join('\n');

    const prompt = `Voici la structure d'un projet:

${structure}

Analyse cette structure et donne:
1. Le type de projet (web, API, CLI, etc.)
2. Les technologies utilisees
3. L'architecture globale
4. Des recommandations`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    return this.success({
      type: 'scan',
      filesCount: files.length,
      structure: files,
      analysis: response.content,
      usage: response.usage,
    });
  }
}
