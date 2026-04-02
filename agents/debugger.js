import { BaseAgent } from './baseAgent.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export class DebuggerAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('Debugger', llmClient, tools);
    this.systemPrompt = this._loadPrompt();
  }

  _loadPrompt() {
    try {
      return readFileSync(
        join(import.meta.dirname, '..', 'prompts', 'debugger.txt'),
        'utf-8'
      );
    } catch {
      return `Tu es un expert en debugging. Tu analyses les erreurs, identifies les causes, et proposes des corrections precises. Tu expliques clairement le probleme et la solution. Reponds toujours en francais.`;
    }
  }

  async execute(task) {
    try {
      const { action, target, errorLog } = task;

      if (action === 'fix') {
        return await this.analyzeError(target, errorLog);
      }
      if (action === 'diagnose') {
        return await this.diagnose(target);
      }

      return this.failed(`Action inconnue : ${action}`);
    } catch (err) {
      return this.failed(err);
    }
  }

  async analyzeError(filePath, errorLog = '') {
    let fileContent = '';
    let fileName = '';

    if (filePath) {
      try {
        const file = await this.tools.fs.readFile(filePath);
        fileContent = file.content;
        fileName = file.relativePath;
      } catch {
        // Le fichier peut ne pas exister, on continue avec le log d'erreur
      }
    }

    const prompt = `Analyse cette erreur et propose une correction:

${fileName ? `Fichier: ${fileName}\n\`\`\`\n${fileContent}\n\`\`\`` : ''}

${errorLog ? `Log d'erreur:\n\`\`\`\n${errorLog}\n\`\`\`` : ''}

Donne:
1. Cause probable de l'erreur
2. Explication claire du probleme
3. Code corrige dans un bloc \`\`\`
4. Comment eviter ce probleme a l'avenir`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    const codeMatch = response.content.match(/```[\w]*\n([\s\S]*?)```/);
    const fixedCode = codeMatch ? codeMatch[1].trim() : null;

    return this.success({
      type: 'fix',
      file: fileName,
      analysis: response.content,
      fixedCode,
      usage: response.usage,
    });
  }

  async diagnose(filePath) {
    const file = await this.tools.fs.readFile(filePath);

    const prompt = `Diagnostique les problemes potentiels dans ce code:

Fichier: ${file.relativePath}

\`\`\`
${file.content}
\`\`\`

Identifie:
1. Bugs potentiels
2. Problemes de performance
3. Failles de securite
4. Mauvaises pratiques`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    return this.success({
      type: 'diagnosis',
      file: file.relativePath,
      analysis: response.content,
      usage: response.usage,
    });
  }
}
