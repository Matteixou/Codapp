import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LONG_TERM = 200;

export class MemoryManager {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
    this.memoryDir = join(projectRoot, '.codapp');
    this.contextFile = join(this.memoryDir, 'context.json');
    this.indexFile = join(this.memoryDir, 'index.json');
    this.codappContextFile = join(projectRoot, '.codappcontext');
    this.shortTerm = [];
    this.longTerm = [];
    this.projectMemory = {};
    this.codappContext = {};
    this.fileIndex = null; // Index du projet (genere par ProjectIndexer)
  }

  async init() {
    if (!existsSync(this.memoryDir)) {
      await mkdir(this.memoryDir, { recursive: true });
    }

    // Charger memoire persistante interne
    if (existsSync(this.contextFile)) {
      const raw = await readFile(this.contextFile, 'utf-8');
      const data = JSON.parse(raw);
      this.longTerm = data.longTerm || [];
      this.projectMemory = data.projectMemory || {};
    }

    // Charger index du projet
    if (existsSync(this.indexFile)) {
      const raw = await readFile(this.indexFile, 'utf-8');
      this.fileIndex = JSON.parse(raw);
    }

    // Charger .codappcontext
    if (existsSync(this.codappContextFile)) {
      const raw = await readFile(this.codappContextFile, 'utf-8');
      this.codappContext = JSON.parse(raw);
    }

    // Nettoyage automatique des entrees expirees
    this._expireOldEntries();
  }

  // Memoire court terme : contexte de la session
  addShortTerm(entry) {
    this.shortTerm.push({
      timestamp: Date.now(),
      ...entry,
    });
    if (this.shortTerm.length > 50) {
      this.shortTerm = this.shortTerm.slice(-50);
    }
  }

  // Memoire long terme avec tag et TTL optionnel
  addLongTerm(entry, ttlDays = 0) {
    this.longTerm.push({
      timestamp: Date.now(),
      expiresAt: ttlDays > 0 ? Date.now() + ttlDays * ONE_DAY_MS : 0,
      ...entry,
    });
    if (this.longTerm.length > MAX_LONG_TERM) {
      this.longTerm = this.longTerm.slice(-MAX_LONG_TERM);
    }
  }

  // Recherche dans la memoire long terme par tag
  searchLongTerm(tag) {
    return this.longTerm.filter((e) => e.tag === tag);
  }

  // Supprime les entrees expirees
  _expireOldEntries() {
    const now = Date.now();
    this.longTerm = this.longTerm.filter(
      (e) => !e.expiresAt || e.expiresAt > now
    );
  }

  // Memoire projet : structure, dependances, decisions
  setProjectInfo(key, value) {
    this.projectMemory[key] = {
      value,
      updatedAt: Date.now(),
    };
  }

  getProjectInfo(key) {
    return this.projectMemory[key]?.value || null;
  }

  // .codappcontext
  setCodappContext(key, value) {
    this.codappContext[key] = {
      value,
      updatedAt: new Date().toISOString(),
    };
  }

  getCodappContext(key) {
    return this.codappContext[key]?.value || null;
  }

  // Sauvegarde l'index du projet
  async saveIndex(index) {
    this.fileIndex = index;
    await writeFile(this.indexFile, JSON.stringify(index, null, 2), 'utf-8');
  }

  // Sauvegarde persistante
  async save() {
    const data = {
      longTerm: this.longTerm,
      projectMemory: this.projectMemory,
      savedAt: new Date().toISOString(),
    };
    await writeFile(this.contextFile, JSON.stringify(data, null, 2), 'utf-8');

    if (Object.keys(this.codappContext).length > 0) {
      await writeFile(this.codappContextFile, JSON.stringify(this.codappContext, null, 2), 'utf-8');
    }
  }

  // Construit le contexte complet pour le LLM
  buildContext() {
    const recentActions = this.shortTerm.slice(-10).map((e) => e.summary || e.action);
    const projectInfo = Object.entries(this.projectMemory).map(
      ([key, val]) => `${key}: ${JSON.stringify(val.value)}`
    );
    const codappCtx = Object.entries(this.codappContext).map(
      ([key, val]) => `${key}: ${JSON.stringify(val.value)}`
    );

    // Resume de l'index si disponible
    let indexSummary = '';
    if (this.fileIndex) {
      const stats = this.fileIndex.stats;
      indexSummary = `Index: ${stats?.totalFiles || 0} fichiers, ${((stats?.totalSize || 0) / 1024).toFixed(1)} Ko.`;
    }

    return {
      recentActions,
      projectInfo,
      codappContext: codappCtx,
      indexSummary,
      summary: [
        `Session: ${this.shortTerm.length} actions.`,
        `Projet: ${Object.keys(this.projectMemory).length} infos.`,
        codappCtx.length > 0 ? `Contexte: ${codappCtx.length} decisions.` : '',
        indexSummary,
      ].filter(Boolean).join(' '),
    };
  }

  clearShortTerm() {
    this.shortTerm = [];
  }
}
