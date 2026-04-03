/**
 * ContextBuilder — Injection RAG automatique de contexte pertinent
 *
 * Pour chaque requête, trouve et injecte automatiquement les fichiers
 * les plus pertinents dans le prompt, sans dépasser la limite de tokens.
 *
 * Pipeline :
 *   1. Extraire les mots-clés de la requête
 *   2. Scorer chaque fichier de l'index (nom + contenu)
 *   3. Lire les N fichiers les plus pertinents
 *   4. Construire un bloc de contexte optimisé
 */

import { readFile } from 'fs/promises';
import { join }     from 'path';

// Tokens max alloués au contexte projet (sur une fenêtre de 32k)
const MAX_CONTEXT_TOKENS  = 8000;
const MAX_FILE_TOKENS     = 2000;
const TOKENS_PER_CHAR     = 0.25; // ~4 chars par token

// Extensions pertinentes pour le code
const CODE_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.java', '.c', '.cpp', '.h',
  '.json', '.yaml', '.yml', '.toml', '.env.example',
  '.md', '.txt', '.css', '.html', '.sh',
]);

// Fichiers systèmes à ignorer
const IGNORE_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml',
  '.DS_Store', 'Thumbs.db',
]);

export class ContextBuilder {
  constructor(projectRoot, indexer, tokenManager) {
    this.projectRoot  = projectRoot;
    this.indexer      = indexer;
    this.tokenManager = tokenManager;
  }

  /**
   * Construit un contexte optimisé pour une requête donnée.
   * @param {string} query — La requête de l'utilisateur
   * @param {object} options
   * @param {string[]} options.forcedFiles — Fichiers à toujours inclure
   * @param {number}   options.maxTokens   — Limite tokens (défaut: MAX_CONTEXT_TOKENS)
   * @returns {string} Le bloc de contexte à injecter dans le prompt
   */
  async build(query, options = {}) {
    const maxTokens   = options.maxTokens || MAX_CONTEXT_TOKENS;
    const forcedFiles = options.forcedFiles || [];

    const keywords = this._extractKeywords(query);
    const candidates = await this._scoreCandidates(keywords, forcedFiles);
    const selected   = this._selectFiles(candidates, maxTokens);

    if (selected.length === 0) return '';

    const blocks = await this._readFiles(selected, maxTokens);
    return this._formatContext(blocks, query);
  }

  // ---- 1. Extraction des mots-clés ----
  _extractKeywords(query) {
    const stop = new Set([
      'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou',
      'est', 'sont', 'dans', 'avec', 'pour', 'sur', 'par', 'que', 'qui',
      'the', 'a', 'an', 'is', 'are', 'in', 'on', 'at', 'to', 'of', 'and',
      'or', 'how', 'what', 'why', 'when', 'where', 'this', 'that',
      'je', 'tu', 'il', 'elle', 'nous', 'vous', 'ils',
      'fais', 'faire', 'peux', 'peut', 'veut', 'veux',
    ]);

    return query
      .toLowerCase()
      .replace(/[^\w\s./-]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !stop.has(w))
      .slice(0, 15); // Limiter à 15 mots-clés
  }

  // ---- 2. Scoring des fichiers ----
  async _scoreCandidates(keywords, forcedFiles) {
    const scores = new Map();

    // Forcer les fichiers explicitement demandés
    for (const f of forcedFiles) {
      scores.set(f, { path: f, score: 1000, forced: true });
    }

    // Si on a un index, utiliser le scoring de l'indexer
    if (this.indexer?.fileIndex?.files) {
      const indexed = this.indexer.findRelevantFiles(keywords.join(' '));
      for (let i = 0; i < indexed.length; i++) {
        const item = indexed[i];
        const path = item.path || item;
        if (!scores.has(path)) {
          scores.set(path, { path, score: (indexed.length - i) * 10 });
        }
      }
    }

    // Bonus pour les fichiers dont le nom contient un mot-clé
    if (this.indexer?.fileIndex?.files) {
      for (const [filePath] of Object.entries(this.indexer.fileIndex.files || {})) {
        const name = filePath.toLowerCase();
        let bonus = 0;
        for (const kw of keywords) {
          if (name.includes(kw)) bonus += 20;
        }
        if (bonus > 0) {
          const existing = scores.get(filePath);
          if (existing) existing.score += bonus;
          else scores.set(filePath, { path: filePath, score: bonus });
        }
      }
    }

    return Array.from(scores.values())
      .filter(c => {
        const ext = '.' + c.path.split('.').pop();
        const base = c.path.split(/[/\\]/).pop();
        return CODE_EXTENSIONS.has(ext) && !IGNORE_FILES.has(base);
      })
      .sort((a, b) => b.score - a.score);
  }

  // ---- 3. Sélection dans la limite de tokens ----
  _selectFiles(candidates, maxTokens) {
    const selected = [];
    let usedTokens = 0;

    for (const c of candidates) {
      if (usedTokens >= maxTokens) break;
      // Estimation grossière : on réserve MAX_FILE_TOKENS par fichier
      const reserved = Math.min(MAX_FILE_TOKENS, maxTokens - usedTokens);
      if (reserved < 100) break;
      selected.push({ ...c, tokenBudget: reserved });
      usedTokens += reserved;
    }

    return selected;
  }

  // ---- 4. Lecture des fichiers ----
  async _readFiles(selected, maxTokens) {
    const blocks = [];
    let totalTokens = 0;

    for (const item of selected) {
      if (totalTokens >= maxTokens) break;
      try {
        const fullPath = join(this.projectRoot, item.path);
        const raw      = await readFile(fullPath, 'utf8');
        const budget   = Math.min(item.tokenBudget, maxTokens - totalTokens);
        const maxChars = Math.floor(budget / TOKENS_PER_CHAR);

        let content = raw;
        let truncated = false;

        if (content.length > maxChars) {
          // Garder le début + la fin (plus utile que le milieu)
          const half = Math.floor(maxChars / 2);
          content = content.slice(0, half) + '\n... [tronqué] ...\n' + content.slice(-half);
          truncated = true;
        }

        const usedTokens = Math.ceil(content.length * TOKENS_PER_CHAR);
        totalTokens += usedTokens;

        blocks.push({
          path:      item.path,
          content,
          truncated,
          forced:    item.forced || false,
        });
      } catch { /* fichier illisible, ignorer */ }
    }

    return blocks;
  }

  // ---- 5. Formatage du bloc de contexte ----
  _formatContext(blocks, query) {
    if (blocks.length === 0) return '';

    const lines = [
      '=== CONTEXTE PROJET ===',
      `Fichiers pertinents pour : "${query}"`,
      '',
    ];

    for (const b of blocks) {
      const ext   = b.path.split('.').pop() || 'text';
      const label = b.forced ? ' [demandé explicitement]' : '';
      lines.push(`--- Fichier : ${b.path}${label} ---`);
      lines.push('```' + ext);
      lines.push(b.content.trim());
      lines.push('```');
      if (b.truncated) lines.push('(fichier tronqué pour respecter la limite de tokens)');
      lines.push('');
    }

    lines.push('=== FIN DU CONTEXTE ===');
    return lines.join('\n');
  }

  /**
   * Construit un contexte minimal pour les requêtes de chat basique
   * (structure du projet uniquement, sans lire les fichiers)
   */
  buildStructureSummary() {
    if (!this.indexer?.fileIndex) return '';
    try {
      return '=== STRUCTURE DU PROJET ===\n' +
        this.indexer.buildTextSummary() +
        '\n=== FIN STRUCTURE ===';
    } catch { return ''; }
  }
}
