import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

export class MemoryManager {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
    this.memoryDir = join(projectRoot, '.codapp');
    this.contextFile = join(this.memoryDir, 'context.json');
    this.codappContextFile = join(projectRoot, '.codappcontext');
    this.shortTerm = [];
    this.longTerm = [];
    this.projectMemory = {};
    this.codappContext = {};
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

    // Charger .codappcontext (memoire projet visible par l'utilisateur)
    if (existsSync(this.codappContextFile)) {
      const raw = await readFile(this.codappContextFile, 'utf-8');
      this.codappContext = JSON.parse(raw);
    }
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

  // Memoire long terme : historique persistant
  addLongTerm(entry) {
    this.longTerm.push({
      timestamp: Date.now(),
      ...entry,
    });
    if (this.longTerm.length > 200) {
      this.longTerm = this.longTerm.slice(-200);
    }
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

  // .codappcontext : memoire de haut niveau lisible par l'utilisateur
  setCodappContext(key, value) {
    this.codappContext[key] = {
      value,
      updatedAt: new Date().toISOString(),
    };
  }

  getCodappContext(key) {
    return this.codappContext[key]?.value || null;
  }

  // Sauvegarde persistante
  async save() {
    // Memoire interne
    const data = {
      longTerm: this.longTerm,
      projectMemory: this.projectMemory,
      savedAt: new Date().toISOString(),
    };
    await writeFile(this.contextFile, JSON.stringify(data, null, 2), 'utf-8');

    // .codappcontext (si modifie)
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

    return {
      recentActions,
      projectInfo,
      codappContext: codappCtx,
      summary: [
        `Session: ${this.shortTerm.length} actions.`,
        `Projet: ${Object.keys(this.projectMemory).length} infos.`,
        codappCtx.length > 0 ? `Contexte: ${codappCtx.length} decisions.` : '',
      ].filter(Boolean).join(' '),
    };
  }

  clearShortTerm() {
    this.shortTerm = [];
  }
}
