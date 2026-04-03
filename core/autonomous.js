import { watch } from 'fs';
import { readFile, stat } from 'fs/promises';
import { join, relative, extname } from 'path';
import { askConfirmation } from './confirm.js';

const CODE_EXTENSIONS = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.c', '.cpp',
  '.go', '.rs', '.rb', '.php', '.vue', '.svelte', '.css', '.html',
]);

const IGNORE = new Set(['node_modules', '.git', '.codapp', 'logs', 'dist', 'build']);

export class AutonomousMode {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.llm = orchestrator.llm;
    this.logger = orchestrator.logger;
    this.tools = orchestrator.tools;
    this.memory = orchestrator.memory;
    this.watchers = [];
    this.running = false;
    this.queue = [];
    this.processing = false;
    this.onEvent = null; // callback pour l'UI
  }

  async start(options = {}) {
    const { watchDirs = ['.'], autoFix = false } = options;
    this.running = true;
    this.autoFix = autoFix;

    this._emit('status', 'Mode autonome demarre');
    await this.logger.info('Autonomous', 'Mode autonome demarre', { watchDirs, autoFix });

    // Analyse initiale du projet
    this._emit('status', 'Analyse initiale du projet...');
    await this.orchestrator.handleIndex();

    // Demarrer la surveillance des fichiers
    for (const dir of watchDirs) {
      this._watchDirectory(join(this.orchestrator.projectRoot, dir));
    }

    this._emit('ready', 'Surveillance active. Modifiez un fichier pour declencher l\'analyse.');
    console.log('\n👁️  Mode autonome actif. Ctrl+C pour arreter.\n');

    // Garder le processus en vie
    return new Promise((resolve) => {
      process.on('SIGINT', () => {
        this.stop();
        resolve();
      });
    });
  }

  stop() {
    this.running = false;
    for (const w of this.watchers) {
      w.close();
    }
    this.watchers = [];
    this._emit('status', 'Mode autonome arrete');
    console.log('\n🛑 Mode autonome arrete.');
  }

  _watchDirectory(dirPath) {
    try {
      const watcher = watch(dirPath, { recursive: true }, (eventType, filename) => {
        if (!filename || !this.running) return;

        // Filtrer les fichiers non pertinents
        const ext = extname(filename);
        if (!CODE_EXTENSIONS.has(ext)) return;

        // Ignorer les dossiers exclus
        const parts = filename.split(/[\\/]/);
        if (parts.some((p) => IGNORE.has(p))) return;

        // Ajouter a la queue avec debounce
        this._enqueue({
          type: eventType,
          file: filename,
          fullPath: join(dirPath, filename),
          timestamp: Date.now(),
        });
      });

      this.watchers.push(watcher);
    } catch (err) {
      this.logger.error('Autonomous', `Erreur surveillance: ${err.message}`);
    }
  }

  _enqueue(event) {
    // Debounce : ignorer les evenements trop rapproches pour le meme fichier
    const existing = this.queue.findIndex((e) => e.file === event.file);
    if (existing >= 0) {
      this.queue[existing] = event;
    } else {
      this.queue.push(event);
    }

    // Traiter la queue apres un delai (debounce)
    if (!this.processing) {
      setTimeout(() => this._processQueue(), 1000);
    }
  }

  async _processQueue() {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;

    while (this.queue.length > 0 && this.running) {
      const event = this.queue.shift();
      await this._handleFileChange(event);
    }

    this.processing = false;
  }

  async _handleFileChange(event) {
    const relativePath = relative(this.orchestrator.projectRoot, event.fullPath);

    try {
      // Verifier que le fichier existe encore
      await stat(event.fullPath);
    } catch {
      this._emit('info', `Fichier supprime: ${relativePath}`);
      return;
    }

    this._emit('change', `Modification detectee: ${relativePath}`);
    console.log(`\n📝 Modification: ${relativePath}`);

    try {
      const content = await readFile(event.fullPath, 'utf-8');

      // Detection rapide de problemes courants
      const problems = this._quickDiagnose(content, extname(event.file));

      if (problems.length > 0) {
        console.log(`\n⚠️  ${problems.length} probleme(s) detecte(s):`);
        problems.forEach((p, i) => console.log(`  ${i + 1}. ${p.message}`));

        this._emit('problems', { file: relativePath, problems });

        // Proposer une analyse approfondie
        if (this.autoFix) {
          await this._autoAnalyze(event.fullPath, problems);
        } else {
          const analyze = await askConfirmation('Lancer une analyse approfondie ?');
          if (analyze) {
            await this._autoAnalyze(event.fullPath, problems);
          }
        }
      } else {
        console.log(`  ✅ Aucun probleme detecte.`);
      }

      // Mettre a jour la memoire
      this.memory.addShortTerm({
        action: 'file_changed',
        file: relativePath,
        problems: problems.length,
      });
    } catch (err) {
      this.logger.error('Autonomous', `Erreur analyse ${relativePath}: ${err.message}`);
    }
  }

  // Diagnostic rapide sans LLM (pattern matching)
  _quickDiagnose(content, ext) {
    const problems = [];
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;

      // console.log oublie
      if (line.match(/^\s*console\.log\(/) && !line.includes('// debug')) {
        problems.push({
          type: 'warning',
          line: lineNum,
          message: `L${lineNum}: console.log() — possiblement a retirer`,
        });
      }

      // TODO/FIXME
      if (line.match(/\/\/\s*(TODO|FIXME|HACK|XXX)/i)) {
        const match = line.match(/\/\/\s*(TODO|FIXME|HACK|XXX)\s*(.*)/i);
        problems.push({
          type: 'info',
          line: lineNum,
          message: `L${lineNum}: ${match[1]}: ${match[2] || '(pas de description)'}`,
        });
      }

      // Catch vide
      if (line.match(/catch\s*\([^)]*\)\s*\{\s*\}/) ||
          (line.match(/catch\s*\([^)]*\)\s*\{/) && lines[i + 1]?.trim() === '}')) {
        problems.push({
          type: 'warning',
          line: lineNum,
          message: `L${lineNum}: catch vide — les erreurs sont ignorees silencieusement`,
        });
      }

      // Variable non utilisee (basique)
      if (ext === '.js' || ext === '.ts') {
        const varMatch = line.match(/^\s*(?:const|let|var)\s+(\w+)\s*=/);
        if (varMatch) {
          const varName = varMatch[1];
          const restOfFile = lines.slice(i + 1).join('\n');
          if (!restOfFile.includes(varName)) {
            problems.push({
              type: 'warning',
              line: lineNum,
              message: `L${lineNum}: "${varName}" semble non utilise`,
            });
          }
        }
      }

      // Ligne trop longue
      if (line.length > 120) {
        problems.push({
          type: 'style',
          line: lineNum,
          message: `L${lineNum}: Ligne trop longue (${line.length} chars)`,
        });
      }
    }

    return problems;
  }

  // Analyse approfondie avec le LLM
  async _autoAnalyze(filePath, quickProblems) {
    console.log('\n🔍 Analyse approfondie en cours...');

    const result = await this.orchestrator.handleCommand('diagnose', [filePath]);

    if (result.status === 'SUCCESS' && result.data?.analysis) {
      console.log('\n🧠 Analyse LLM:');
      console.log(result.data.analysis);

      this._emit('analysis', { file: filePath, analysis: result.data.analysis });

      // Proposer la correction
      const fix = await askConfirmation('Appliquer les corrections suggerees ?');
      if (fix) {
        const fixResult = await this.orchestrator.handleCommand('fix', [filePath]);
        if (fixResult.status === 'SUCCESS') {
          console.log('\n✅ Corrections appliquees');
          this._emit('fixed', { file: filePath });
        }
      }
    }
  }

  _emit(type, data) {
    if (this.onEvent) {
      this.onEvent({ type, data, timestamp: Date.now() });
    }
  }
}
