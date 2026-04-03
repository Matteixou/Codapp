import { BaseAgent } from './baseAgent.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export class TesterAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('Tester', llmClient, tools);
    this.systemPrompt = this._loadPrompt();
  }

  _loadPrompt() {
    try {
      return readFileSync(
        join(import.meta.dirname, '..', 'prompts', 'tester.txt'),
        'utf-8'
      );
    } catch {
      return `Tu es un expert en tests logiciels. Tu generes des tests unitaires et d'integration complets, clairs et maintenables. Tu utilises les frameworks de test adaptes au langage detecte (Jest pour JS/TS, pytest pour Python, etc.). Reponds toujours en francais pour les commentaires.`;
    }
  }

  async execute(task) {
    try {
      const { action } = task;
      if (action === 'generate') return await this.generateTests(task.target, task.description);
      if (action === 'run') return await this.runTests(task.target);
      if (action === 'coverage') return await this.checkCoverage();
      return this.failed(`Action inconnue : ${action}`);
    } catch (err) {
      return this.failed(err);
    }
  }

  async generateTests(filePath, instructions = '') {
    const file = await this.tools.fs.readFile(filePath);
    const framework = this._detectFramework(file.extension);

    const prompt = `Genere des tests complets pour ce fichier avec ${framework}:

Fichier: ${file.relativePath}

\`\`\`${file.extension.slice(1)}
${file.content}
\`\`\`

${instructions ? `Instructions: ${instructions}` : ''}

Genere:
1. Tests unitaires pour chaque fonction/methode
2. Tests des cas limites (edge cases)
3. Tests des erreurs attendues
4. Un test d'integration si pertinent

Format: fichier de test complet dans un bloc \`\`\`
Nom du fichier de test suggere avec "Fichier: ..."`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    const codeMatch = response.content.match(/```[\w]*\n([\s\S]*?)```/);
    const testCode = codeMatch ? codeMatch[1].trim() : response.content;

    const fileMatch = response.content.match(/fichier\s*:\s*`?([^\s`\n]+)`?/i);
    const suggestedFile = fileMatch
      ? fileMatch[1]
      : file.relativePath.replace(/\.(js|ts)$/, '.test.$1');

    return this.success({
      type: 'generate-tests',
      sourceFile: file.relativePath,
      testFile: suggestedFile,
      framework,
      testCode,
      fullResponse: response.content,
      usage: response.usage,
    });
  }

  async runTests(pattern = '') {
    const cmd = this._buildTestCommand(pattern);

    const result = await this.tools.terminal.runCommand(cmd, { timeout: 60000 });

    return this.success({
      type: 'run-tests',
      command: cmd,
      success: result.success,
      output: result.stdout,
      errors: result.stderr,
      exitCode: result.exitCode,
    });
  }

  async checkCoverage() {
    // Detecte le gestionnaire de tests disponible
    let cmd = 'npm test -- --coverage 2>&1 || npx jest --coverage 2>&1';

    const result = await this.tools.terminal.runCommand(cmd, { timeout: 120000 });
    const coverageMatch = result.stdout.match(/All files[^\n]*\|\s*([\d.]+)/);
    const coverage = coverageMatch ? parseFloat(coverageMatch[1]) : null;

    return this.success({
      type: 'coverage',
      coverage,
      output: result.stdout,
      success: result.success,
    });
  }

  _detectFramework(ext) {
    const map = {
      '.js': 'Jest',
      '.ts': 'Jest + TypeScript',
      '.jsx': 'Jest + React Testing Library',
      '.tsx': 'Jest + React Testing Library',
      '.py': 'pytest',
      '.go': 'testing (stdlib)',
      '.rs': 'cargo test',
      '.java': 'JUnit',
      '.rb': 'RSpec',
      '.php': 'PHPUnit',
    };
    return map[ext] || 'Jest';
  }

  _buildTestCommand(pattern = '') {
    // Cherche jest, puis vitest, puis npm test
    if (pattern) {
      return `npx jest "${pattern}" --no-coverage 2>&1`;
    }
    return 'npm test 2>&1';
  }
}
