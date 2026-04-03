import { BaseAgent } from './baseAgent.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export class OptimizerAgent extends BaseAgent {
  constructor(llmClient, tools) {
    super('Optimizer', llmClient, tools);
    this.systemPrompt = this._loadPrompt();
  }

  _loadPrompt() {
    try {
      return readFileSync(
        join(import.meta.dirname, '..', 'prompts', 'optimizer.txt'),
        'utf-8'
      );
    } catch {
      return `Tu es un expert en optimisation de code. Tu identifies les goulets d'etranglement, les mauvaises pratiques de performance, les patterns inefficaces et les opportunites de refactoring avance. Tu proposes des ameliorations concretes et mesurables. Reponds en francais.`;
    }
  }

  async execute(task) {
    try {
      const { action } = task;
      if (action === 'optimize') return await this.optimizeFile(task.target, task.description);
      if (action === 'audit') return await this.auditPerformance(task.target);
      if (action === 'complexity') return await this.analyzeComplexity(task.target);
      return this.failed(`Action inconnue : ${action}`);
    } catch (err) {
      return this.failed(err);
    }
  }

  async optimizeFile(filePath, focus = '') {
    const file = await this.tools.fs.readFile(filePath);

    const focusArea = focus || 'performance, lisibilite, maintenabilite';

    const prompt = `Optimise ce code en te concentrant sur: ${focusArea}

Fichier: ${file.relativePath}

\`\`\`${file.extension.slice(1)}
${file.content}
\`\`\`

Analyse et optimise:
1. **Performance** : algorithmes inefficaces, boucles inutiles, memoire
2. **Lisibilite** : nommage, structure, commentaires
3. **Maintenabilite** : duplication, couplage, cohesion
4. **Securite** : vulnerabilites, entrees non validees

Format de reponse:
### Problemes detectes
(liste des problemes avec severite : critique/majeur/mineur)

### Code optimise
\`\`\`${file.extension.slice(1)}
(code optimise complet)
\`\`\`

### Changelog
(ce qui a change et pourquoi)`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    const codeMatch = response.content.match(/```[\w]*\n([\s\S]*?)```/);
    const optimizedCode = codeMatch ? codeMatch[1].trim() : null;

    // Calcul basique du gain de lignes
    const originalLines = file.content.split('\n').length;
    const optimizedLines = optimizedCode ? optimizedCode.split('\n').length : originalLines;

    return this.success({
      type: 'optimize',
      file: file.relativePath,
      originalLines,
      optimizedLines,
      linesDiff: optimizedLines - originalLines,
      optimizedCode,
      analysis: response.content,
      usage: response.usage,
    });
  }

  async auditPerformance(dirPath) {
    const files = await this.tools.fs.scanDirectory(dirPath);
    const codeFiles = files.filter(
      (f) => f.type === 'file' && ['.js', '.ts', '.py'].includes(f.extension) && f.size < 30000
    );

    if (codeFiles.length === 0) {
      return this.failed('Aucun fichier de code trouve pour l\'audit');
    }

    // Audit rapide sans LLM basé sur des patterns
    const issues = [];
    for (const f of codeFiles.slice(0, 20)) {
      try {
        const file = await this.tools.fs.readFile(f.path);
        const fileIssues = this._staticAudit(file.content, f.path);
        issues.push(...fileIssues);
      } catch {
        // skip
      }
    }

    // Résumé LLM des issues les plus critiques
    let summary = '';
    if (issues.length > 0) {
      const topIssues = issues.slice(0, 15).map((i) => `${i.file}:${i.line} — ${i.message}`).join('\n');
      const prompt = `Voici les problemes de performance detectes dans ce projet:\n\n${topIssues}\n\nDonne un resume concis et les 3 actions prioritaires.`;
      const resp = await this.llm.ask(prompt, this.systemPrompt);
      summary = resp.content;
    }

    return this.success({
      type: 'audit',
      filesAudited: codeFiles.length,
      issuesFound: issues.length,
      issues: issues.slice(0, 30),
      summary: summary || 'Aucun probleme majeur detecte.',
    });
  }

  async analyzeComplexity(filePath) {
    const file = await this.tools.fs.readFile(filePath);
    const metrics = this._computeMetrics(file.content);

    const prompt = `Analyse la complexite de ce fichier et propose des simplifications:

Fichier: ${file.relativePath}
Metriques detectees:
- Lignes: ${metrics.lines}
- Fonctions: ${metrics.functions}
- Imbrication max: ${metrics.maxNesting}
- Complexite cyclomatique estimee: ${metrics.cyclomaticEstimate}

\`\`\`
${file.content.slice(0, 3000)}
\`\`\`

Identifie les fonctions trop complexes et propose des refactorisations.`;

    const response = await this.llm.ask(prompt, this.systemPrompt);

    return this.success({
      type: 'complexity',
      file: file.relativePath,
      metrics,
      recommendations: response.content,
      usage: response.usage,
    });
  }

  // Audit statique rapide sans LLM
  _staticAudit(content, filePath) {
    const issues = [];
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ln = i + 1;

      // Boucle dans boucle avec tableau (O(n²) potentiel)
      if (line.match(/for\s*\(/) && lines.slice(i + 1, i + 15).some((l) => l.match(/\.find\(|\.filter\(|\.includes\(/))) {
        issues.push({ file: filePath, line: ln, severity: 'majeur', message: 'Recherche dans tableau a l\'interieur d\'une boucle (O(n²))' });
      }

      // await dans une boucle
      if (line.match(/for\s*\(|while\s*\(/) && lines.slice(i + 1, i + 10).some((l) => l.match(/\bawait\b/))) {
        issues.push({ file: filePath, line: ln, severity: 'majeur', message: 'await dans une boucle — utiliser Promise.all()' });
      }

      // Concatenation dans boucle
      if (line.match(/\+=\s*["'`]/) && lines.slice(Math.max(0, i - 5), i).some((l) => l.match(/for\s*\(|while\s*\(/))) {
        issues.push({ file: filePath, line: ln, severity: 'mineur', message: 'Concatenation de chaine dans une boucle — utiliser un tableau + join()' });
      }

      // JSON.parse/stringify dans une boucle
      if (line.match(/JSON\.(parse|stringify)/) && lines.slice(Math.max(0, i - 5), i).some((l) => l.match(/for\s*\(|while\s*\(/))) {
        issues.push({ file: filePath, line: ln, severity: 'mineur', message: 'JSON.parse/stringify dans une boucle — mettre en cache' });
      }
    }

    return issues;
  }

  _computeMetrics(content) {
    const lines = content.split('\n');
    let maxNesting = 0;
    let currentNesting = 0;
    let functions = 0;
    let cyclomaticEstimate = 1;

    for (const line of lines) {
      currentNesting += (line.match(/\{/g) || []).length;
      currentNesting -= (line.match(/\}/g) || []).length;
      if (currentNesting > maxNesting) maxNesting = currentNesting;
      if (line.match(/function\s+\w+|=>\s*\{|async\s+\w+\s*\(/)) functions++;
      if (line.match(/\bif\b|\belse\b|\bfor\b|\bwhile\b|\bcase\b|\bcatch\b|\b\?\s/)) cyclomaticEstimate++;
    }

    return { lines: lines.length, functions, maxNesting, cyclomaticEstimate };
  }
}
