// Gestion intelligente du contexte pour minimiser les tokens envoyes au LLM

export class TokenManager {
  constructor(options = {}) {
    // Estimation : 1 token ~ 4 caracteres
    this.maxContextChars = (options.maxTokens || 4096) * 4;
    this.reserveForResponse = (options.reserveTokens || 1024) * 4;
    this.availableChars = this.maxContextChars - this.reserveForResponse;
  }

  // Construit un contexte optimise a partir de multiples sources
  buildOptimizedContext(sources) {
    const parts = [];
    let usedChars = 0;

    // Trier par priorite decroissante
    const sorted = [...sources].sort((a, b) => (b.priority || 0) - (a.priority || 0));

    for (const source of sorted) {
      const content = typeof source === 'string' ? source : source.content;
      const label = source.label || '';

      if (usedChars + content.length <= this.availableChars) {
        parts.push(label ? `--- ${label} ---\n${content}` : content);
        usedChars += content.length + (label ? label.length + 10 : 0);
      } else {
        // Tronquer si c'est la derniere chance d'inclure du contexte
        const remaining = this.availableChars - usedChars;
        if (remaining > 200) {
          const truncated = content.slice(0, remaining - 50);
          parts.push(label ? `--- ${label} (tronque) ---\n${truncated}...` : `${truncated}...`);
          usedChars = this.availableChars;
        }
        break;
      }
    }

    return {
      context: parts.join('\n\n'),
      usedChars,
      maxChars: this.availableChars,
      utilization: Math.round((usedChars / this.availableChars) * 100),
    };
  }

  // Resume un fichier pour reduire les tokens
  summarizeForContext(fileContent, filePath) {
    const lines = fileContent.split('\n');

    // Fichier court : on l'envoie en entier
    if (lines.length <= 50) {
      return fileContent;
    }

    // Fichier long : on extrait la structure
    const important = [];
    let inComment = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Bloc de commentaire
      if (line.startsWith('/*')) inComment = true;
      if (line.includes('*/')) { inComment = false; continue; }
      if (inComment) continue;

      // Lignes structurelles
      if (
        line.startsWith('import ') ||
        line.startsWith('export ') ||
        line.startsWith('class ') ||
        line.startsWith('function ') ||
        line.startsWith('async function ') ||
        line.match(/^\s*(get|set|static|async)?\s*\w+\s*\(/) ||
        line.startsWith('const ') && (line.includes('= (') || line.includes('=>')) ||
        line.startsWith('module.exports') ||
        line.startsWith('// ')
      ) {
        important.push(`${i + 1}: ${lines[i]}`);
      }
    }

    return [
      `[Resume de ${filePath} — ${lines.length} lignes, structure extraite:]`,
      '',
      ...important,
    ].join('\n');
  }

  // Estime le nombre de tokens d'un texte
  estimateTokens(text) {
    return Math.ceil(text.length / 4);
  }
}
