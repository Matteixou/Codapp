import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

export class MemoryManager {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
    this.memoryDir = join(projectRoot, '.codapp');
    this.contextFile = join(this.memoryDir, 'context.json');
    this.shortTerm = [];
    this.longTerm = [];
    this.projectMemory = {};
  }

  async init() {
    if (!existsSync(this.memoryDir)) {
      await mkdir(this.memoryDir, { recursive: true });
    }
    if (existsSync(this.contextFile)) {
      const raw = await readFile(this.contextFile, 'utf-8');
      const data = JSON.parse(raw);
      this.longTerm = data.longTerm || [];
      this.projectMemory = data.projectMemory || {};
    }
  }

  // Memoire court terme : contexte de la session
  addShortTerm(entry) {
    this.shortTerm.push({
      timestamp: Date.now(),
      ...entry,
    });
    // Limite la taille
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
    // Limite la taille, garde les plus recents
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

  // Sauvegarde persistante
  async save() {
    const data = {
      longTerm: this.longTerm,
      projectMemory: this.projectMemory,
      savedAt: new Date().toISOString(),
    };
    await writeFile(this.contextFile, JSON.stringify(data, null, 2), 'utf-8');
  }

  // Construit le contexte pour le LLM
  buildContext() {
    const recentActions = this.shortTerm.slice(-10).map((e) => e.summary || e.action);
    const projectInfo = Object.entries(this.projectMemory).map(
      ([key, val]) => `${key}: ${JSON.stringify(val.value)}`
    );

    return {
      recentActions,
      projectInfo,
      summary: `Session: ${this.shortTerm.length} actions. Projet: ${Object.keys(this.projectMemory).length} infos memorisees.`,
    };
  }

  clearShortTerm() {
    this.shortTerm = [];
  }
}
