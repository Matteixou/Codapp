import { readFile, readdir, stat } from 'fs/promises';
import { join, relative, extname } from 'path';

const CODE_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.c', '.cpp', '.h',
  '.cs', '.go', '.rs', '.rb', '.php', '.vue', '.svelte',
  '.html', '.css', '.json', '.yaml', '.yml', '.sql', '.sh', '.md',
]);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.codapp', 'logs', 'dist', 'build',
  'coverage', '.next', '__pycache__', '.venv', 'vendor',
]);

export class SearchTool {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
  }

  // Recherche dans tous les fichiers du projet
  async searchInFiles(query, options = {}) {
    const { maxResults = 20, caseSensitive = false, regex = false } = options;
    const results = [];

    let pattern;
    if (regex) {
      pattern = new RegExp(query, caseSensitive ? 'g' : 'gi');
    } else {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
    }

    await this._searchRecursive(this.projectRoot, pattern, results, maxResults, 0);

    return {
      query,
      totalMatches: results.reduce((s, r) => s + r.matches.length, 0),
      filesMatched: results.length,
      results,
    };
  }

  async _searchRecursive(dir, pattern, results, maxResults, depth) {
    if (depth > 8 || results.length >= maxResults) return;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxResults) break;
      if (IGNORE_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;

      const fullPath = join(dir, entry.name);

      if (entry.isDirectory()) {
        await this._searchRecursive(fullPath, pattern, results, maxResults, depth + 1);
      } else if (entry.isFile()) {
        const ext = extname(entry.name);
        if (!CODE_EXTENSIONS.has(ext)) continue;

        const stats = await stat(fullPath);
        if (stats.size > 100000) continue; // Skip fichiers > 100Ko

        try {
          const content = await readFile(fullPath, 'utf-8');
          const lines = content.split('\n');
          const matches = [];

          for (let i = 0; i < lines.length; i++) {
            if (pattern.test(lines[i])) {
              matches.push({
                line: i + 1,
                content: lines[i].trim().slice(0, 200),
                // Contexte : 1 ligne avant et apres
                before: i > 0 ? lines[i - 1].trim().slice(0, 100) : '',
                after: i < lines.length - 1 ? lines[i + 1].trim().slice(0, 100) : '',
              });
            }
            // Reset regex lastIndex
            pattern.lastIndex = 0;
          }

          if (matches.length > 0) {
            results.push({
              file: relative(this.projectRoot, fullPath),
              matchCount: matches.length,
              matches,
            });
          }
        } catch {
          // Fichier non lisible
        }
      }
    }
  }

  // Recherche les fichiers par nom/pattern
  async findFiles(namePattern, options = {}) {
    const { maxResults = 30 } = options;
    const pattern = new RegExp(namePattern.replace(/\*/g, '.*'), 'i');
    const results = [];

    await this._findRecursive(this.projectRoot, pattern, results, maxResults, 0);
    return results;
  }

  async _findRecursive(dir, pattern, results, maxResults, depth) {
    if (depth > 8 || results.length >= maxResults) return;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxResults) break;
      if (IGNORE_DIRS.has(entry.name)) continue;

      const fullPath = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (pattern.test(entry.name)) {
          results.push({ name: entry.name, path: relative(this.projectRoot, fullPath), type: 'directory' });
        }
        await this._findRecursive(fullPath, pattern, results, maxResults, depth + 1);
      } else if (pattern.test(entry.name)) {
        results.push({ name: entry.name, path: relative(this.projectRoot, fullPath), type: 'file' });
      }
    }
  }
}
