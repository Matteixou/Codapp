import { readFile, readdir, stat } from 'fs/promises';
import { join, relative, extname } from 'path';
import { existsSync } from 'fs';

const CODE_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.c', '.cpp', '.h',
  '.cs', '.go', '.rs', '.rb', '.php', '.swift', '.kt', '.vue', '.svelte',
  '.html', '.css', '.scss', '.less', '.json', '.yaml', '.yml', '.xml',
  '.sql', '.sh', '.bash', '.md', '.txt',
]);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.codapp', 'logs', 'dist', 'build',
  'coverage', '.next', '.nuxt', '__pycache__', '.venv', 'vendor',
]);

export class ProjectIndexer {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
    this.index = {
      files: [],
      dependencies: {},
      structure: {},
      stats: {},
      createdAt: null,
    };
  }

  async buildIndex() {
    this.index.files = [];
    this.index.createdAt = new Date().toISOString();

    await this._scanRecursive(this.projectRoot, 0);

    this.index.stats = {
      totalFiles: this.index.files.length,
      totalSize: this.index.files.reduce((s, f) => s + f.size, 0),
      byExtension: this._groupByExtension(),
      byDirectory: this._groupByDirectory(),
    };

    this._detectDependencies();
    return this.index;
  }

  async _scanRecursive(dir, depth) {
    if (depth > 8) return;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;

      const fullPath = join(dir, entry.name);
      const relativePath = relative(this.projectRoot, fullPath);

      if (entry.isDirectory()) {
        await this._scanRecursive(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const ext = extname(entry.name);
        if (!CODE_EXTENSIONS.has(ext)) continue;

        const stats = await stat(fullPath);
        const fileInfo = {
          name: entry.name,
          path: relativePath,
          extension: ext,
          size: stats.size,
          modifiedAt: stats.mtime.toISOString(),
        };

        // Generer un resume leger pour les fichiers de code
        if (stats.size < 50000) {
          try {
            const content = await readFile(fullPath, 'utf-8');
            fileInfo.summary = this._summarizeFile(content, ext);
            fileInfo.lineCount = content.split('\n').length;
          } catch {
            // Fichier non lisible
          }
        }

        this.index.files.push(fileInfo);
      }
    }
  }

  // Resume leger d'un fichier sans LLM (extraction de structure)
  _summarizeFile(content, ext) {
    const lines = content.split('\n');
    const summary = {
      imports: [],
      exports: [],
      functions: [],
      classes: [],
    };

    for (const line of lines) {
      const trimmed = line.trim();

      // Imports
      if (trimmed.startsWith('import ') || trimmed.startsWith('const ') && trimmed.includes('require(')) {
        summary.imports.push(trimmed.slice(0, 100));
      }
      // Exports
      if (trimmed.startsWith('export ')) {
        summary.exports.push(trimmed.slice(0, 100));
      }
      // Fonctions
      const fnMatch = trimmed.match(/(?:async\s+)?(?:function\s+(\w+)|(\w+)\s*(?:=\s*)?(?:async\s*)?\()/);
      if (fnMatch && (trimmed.startsWith('function') || trimmed.startsWith('async function') || trimmed.includes('=>'))) {
        summary.functions.push(fnMatch[1] || fnMatch[2] || 'anonymous');
      }
      // Methodes de classe
      const methodMatch = trimmed.match(/^\s*(?:async\s+)?(\w+)\s*\([^)]*\)\s*\{/);
      if (methodMatch && !trimmed.startsWith('if') && !trimmed.startsWith('for') && !trimmed.startsWith('while')) {
        summary.functions.push(methodMatch[1]);
      }
      // Classes
      const classMatch = trimmed.match(/^(?:export\s+)?class\s+(\w+)/);
      if (classMatch) {
        summary.classes.push(classMatch[1]);
      }
    }

    // Deduplicate
    summary.functions = [...new Set(summary.functions)];

    return summary;
  }

  _groupByExtension() {
    const groups = {};
    for (const file of this.index.files) {
      if (!groups[file.extension]) {
        groups[file.extension] = { count: 0, totalSize: 0 };
      }
      groups[file.extension].count++;
      groups[file.extension].totalSize += file.size;
    }
    return groups;
  }

  _groupByDirectory() {
    const groups = {};
    for (const file of this.index.files) {
      const dir = file.path.includes('/') || file.path.includes('\\')
        ? file.path.replace(/[\\/][^\\/]+$/, '')
        : '.';
      if (!groups[dir]) groups[dir] = 0;
      groups[dir]++;
    }
    return groups;
  }

  // Detecte les dependances a partir de package.json, requirements.txt, etc.
  _detectDependencies() {
    const pkgFile = this.index.files.find((f) => f.name === 'package.json');
    if (pkgFile) {
      try {
        const pkgPath = join(this.projectRoot, pkgFile.path);
        if (existsSync(pkgPath)) {
          const raw = require('fs').readFileSync(pkgPath, 'utf-8');
          const pkg = JSON.parse(raw);
          this.index.dependencies = {
            type: 'npm',
            runtime: Object.keys(pkg.dependencies || {}),
            dev: Object.keys(pkg.devDependencies || {}),
          };
        }
      } catch {
        // Erreur de parsing
      }
    }
  }

  // Construit un resume textuel compact pour le LLM
  buildTextSummary() {
    const { stats, files, dependencies } = this.index;
    const lines = [
      `Projet: ${this.index.files.length} fichiers, ${(stats.totalSize / 1024).toFixed(1)} Ko`,
      '',
      'Structure:',
    ];

    for (const [dir, count] of Object.entries(stats.byDirectory || {})) {
      lines.push(`  ${dir}/ (${count} fichiers)`);
    }

    lines.push('', 'Technologies:');
    for (const [ext, info] of Object.entries(stats.byExtension || {})) {
      lines.push(`  ${ext}: ${info.count} fichiers`);
    }

    if (dependencies.runtime?.length) {
      lines.push('', `Dependances: ${dependencies.runtime.join(', ')}`);
    }

    lines.push('', 'Modules principaux:');
    for (const file of files) {
      if (!file.summary) continue;
      const parts = [];
      if (file.summary.classes.length) parts.push(`classes: ${file.summary.classes.join(', ')}`);
      if (file.summary.functions.length) parts.push(`fonctions: ${file.summary.functions.slice(0, 5).join(', ')}`);
      if (parts.length) {
        lines.push(`  ${file.path} — ${parts.join(' | ')}`);
      }
    }

    return lines.join('\n');
  }

  // Retourne les fichiers pertinents pour une requete donnee
  findRelevantFiles(query) {
    const queryLower = query.toLowerCase();
    const scored = this.index.files.map((file) => {
      let score = 0;
      if (file.name.toLowerCase().includes(queryLower)) score += 10;
      if (file.path.toLowerCase().includes(queryLower)) score += 5;
      if (file.summary) {
        for (const cls of file.summary.classes) {
          if (cls.toLowerCase().includes(queryLower)) score += 8;
        }
        for (const fn of file.summary.functions) {
          if (fn.toLowerCase().includes(queryLower)) score += 6;
        }
        for (const imp of file.summary.imports) {
          if (imp.toLowerCase().includes(queryLower)) score += 3;
        }
      }
      return { ...file, score };
    });

    return scored.filter((f) => f.score > 0).sort((a, b) => b.score - a.score);
  }
}
