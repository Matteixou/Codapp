import { LLMClient } from '../llm/client.js';
import { FsTool } from '../tools/fsTool.js';
import { TerminalTool } from '../tools/terminalTool.js';
import { GitTool } from '../tools/gitTool.js';
import { SearchTool } from '../tools/searchTool.js';
import { MemoryManager } from '../memory/memoryManager.js';
import { Logger } from './logger.js';
import { TokenManager } from './tokenManager.js';
import { ProjectIndexer } from './indexer.js';
import { Planner } from './planner.js';
import { AutonomousMode } from './autonomous.js';
import { PermissionGuard } from './permissions.js';
import { askConfirmation, showDiffAndConfirm } from './confirm.js';
import { AnalyzerAgent } from '../agents/analyzer.js';
import { GeneratorAgent } from '../agents/generator.js';
import { DebuggerAgent } from '../agents/debugger.js';
import { FileManagerAgent } from '../agents/fileManager.js';
import { TesterAgent } from '../agents/tester.js';
import { OptimizerAgent } from '../agents/optimizer.js';
import { ContextBuilder } from './contextBuilder.js';

export class Orchestrator {
  constructor(projectRoot, options = {}) {
    this.projectRoot = projectRoot;
    this.dryRun = options.dryRun || false;
    this.autoConfirm = options.autoConfirm || false;

    this.llm = new LLMClient();
    this.memory = new MemoryManager(projectRoot);
    this.logger = new Logger(projectRoot);
    this.tokenManager = new TokenManager();
    this.indexer = new ProjectIndexer(projectRoot);
    this.planner = new Planner(this);
    this.autonomous = new AutonomousMode(this);
    this.permissions = new PermissionGuard({ autoConfirm: options.autoConfirm });
    this.contextBuilder = new ContextBuilder(projectRoot, this.indexer, this.tokenManager);

    // Init tools
    this.tools = {
      fs: new FsTool(projectRoot),
      terminal: new TerminalTool(projectRoot),
      git: new GitTool(projectRoot),
      search: new SearchTool(projectRoot),
    };

    // Init agents (6 agents : Phase 1-2 + V2)
    this.agents = {
      analyzer:    new AnalyzerAgent(this.llm, this.tools),
      generator:   new GeneratorAgent(this.llm, this.tools),
      debugger:    new DebuggerAgent(this.llm, this.tools),
      fileManager: new FileManagerAgent(this.llm, this.tools),
      tester:      new TesterAgent(this.llm, this.tools),
      optimizer:   new OptimizerAgent(this.llm, this.tools),
    };
  }

  async init() {
    await this.memory.init();
    await this.logger.info('Orchestrator', 'Codapp initialise', {
      projectRoot: this.projectRoot,
      dryRun: this.dryRun,
    });
  }

  async routeRequest(command) {
    const routing = {
      // Agents Phase 1
      explain:   { agent: 'analyzer',    action: 'explain',    permission: 'read_file' },
      scan:      { agent: 'analyzer',    action: 'scan',       permission: 'scan_directory' },
      create:    { agent: 'generator',   action: 'create',     permission: 'create_file' },
      refactor:  { agent: 'generator',   action: 'refactor',   permission: 'write_file' },
      fix:       { agent: 'debugger',    action: 'fix',        permission: 'read_file' },
      diagnose:  { agent: 'debugger',    action: 'diagnose',   permission: 'read_file' },
      read:      { agent: 'fileManager', action: 'read',       permission: 'read_file' },
      write:     { agent: 'fileManager', action: 'write',      permission: 'write_file' },
      // Agents V2
      test:      { agent: 'tester',      action: 'generate',   permission: 'read_file' },
      runtest:   { agent: 'tester',      action: 'run',        permission: 'run_test' },
      optimize:  { agent: 'optimizer',   action: 'optimize',   permission: 'read_file' },
      audit:     { agent: 'optimizer',   action: 'audit',      permission: 'scan_directory' },
      complexity:{ agent: 'optimizer',   action: 'complexity', permission: 'read_file' },
    };

    return routing[command] || null;
  }

  async handleCommand(command, args = [], options = {}) {
    const startTime = Date.now();

    // Commandes speciales
    if (command === 'ask') return this.handleFreeInput(args.join(' '));
    if (command === 'run') return this.handleRun(args, options);
    if (command === 'apply') return this.handleApply(args, options);
    if (command === 'index') return this.handleIndex();
    if (command === 'search') return this.handleSearch(args, options);
    if (command === 'plan') return this.handlePlan(args, options);
    if (command === 'watch') return this.handleWatch(options);

    const route = await this.routeRequest(command);

    if (!route) {
      return await this.handleFreeInput(command, args.join(' '));
    }

    const agent = this.agents[route.agent];
    const task = this._buildTask(route.action, args, options);

    // Vérification des permissions
    const perm = this.permissions.enforce(route.permission || 'read_file');
    if (perm.needsConfirm) {
      const desc = route.permission || command;
      const ok = await askConfirmation(`Permission requise : ${desc} sur ${args[0] || 'projet'}`);
      if (!ok) {
        return { agent: route.agent, status: 'FAILED', error: 'Refuse par l\'utilisateur' };
      }
    }

    await this.logger.info('Orchestrator', `Commande: ${command}`, { agent: route.agent, args });

    this.memory.addShortTerm({
      action: command,
      agent: route.agent,
      args,
    });

    const result = await agent.execute(task);
    const duration = Date.now() - startTime;

    await this.logger.logAgentAction(route.agent, command, args, result, duration);

    this.memory.addShortTerm({
      action: `${command}_result`,
      status: result.status,
      summary: result.data?.type || result.error,
    });

    await this.memory.save();
    return result;
  }

  // Phase 3 : Indexation du projet complet
  async handleIndex() {
    await this.logger.info('Indexer', 'Indexation du projet...');
    const index = await this.indexer.buildIndex();
    await this.memory.saveIndex(index);

    // Sauvegarder un resume dans la memoire projet
    this.memory.setProjectInfo('lastIndexAt', new Date().toISOString());
    this.memory.setProjectInfo('totalFiles', index.stats.totalFiles);
    this.memory.setProjectInfo('technologies', Object.keys(index.stats.byExtension));
    await this.memory.save();

    return {
      agent: 'Indexer',
      status: 'SUCCESS',
      data: {
        type: 'index',
        stats: index.stats,
        summary: this.indexer.buildTextSummary(),
      },
    };
  }

  // Phase 3 : Recherche dans tout le projet
  async handleSearch(args, options = {}) {
    const query = args.join(' ');
    if (!query) {
      return { agent: 'Search', status: 'FAILED', error: 'Requete de recherche vide' };
    }

    await this.logger.info('Search', `Recherche: "${query}"`);

    // Recherche dans les fichiers
    const fileResults = await this.tools.search.searchInFiles(query, options);

    // Si on a un index, chercher aussi dans les structures
    let indexResults = [];
    if (this.memory.fileIndex) {
      indexResults = this.indexer.findRelevantFiles(query);
    }

    return {
      agent: 'Search',
      status: 'SUCCESS',
      data: {
        type: 'search',
        query,
        codeMatches: fileResults,
        indexMatches: indexResults.slice(0, 10),
      },
    };
  }

  // Phase 3 : Plan-then-execute
  async handlePlan(args, options = {}) {
    const request = args.join(' ');
    if (!request) {
      return { agent: 'Planner', status: 'FAILED', error: 'Description du plan requise' };
    }

    // Utiliser l'index du projet comme contexte si disponible
    let projectSummary = '';
    if (this.memory.fileIndex) {
      projectSummary = this.indexer.buildTextSummary();
    }

    return this.planner.planAndExecute(request, projectSummary);
  }

  // Pipeline multi-agents
  async handlePipeline(steps) {
    await this.logger.info('Orchestrator', `Pipeline demarre avec ${steps.length} etapes`);

    const results = [];
    let context = '';

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      await this.logger.info('Orchestrator', `Etape ${i + 1}/${steps.length}: ${step.command}`);

      if (context) {
        step.options = { ...step.options, context };
      }

      const result = await this.handleCommand(step.command, step.args, step.options || {});
      results.push(result);

      if (result.status === 'FAILED') {
        await this.logger.error('Orchestrator', `Pipeline arrete a l'etape ${i + 1}`, { error: result.error });
        return {
          agent: 'Orchestrator',
          status: 'FAILED',
          error: `Pipeline echoue a l'etape ${i + 1}: ${result.error}`,
          data: { completedSteps: results },
        };
      }

      context += `\n--- Resultat etape ${i + 1} (${step.command}) ---\n`;
      context += JSON.stringify(result.data, null, 2).slice(0, 2000);
    }

    return {
      agent: 'Orchestrator',
      status: 'SUCCESS',
      data: { type: 'pipeline', stepsCompleted: results.length, results },
    };
  }

  // Commande "run"
  async handleRun(args, options = {}) {
    const command = args.join(' ');

    if (!this.autoConfirm) {
      const confirmed = await askConfirmation(`Executer: ${command}`);
      if (!confirmed) {
        return { agent: 'Orchestrator', status: 'FAILED', error: 'Annule par l\'utilisateur' };
      }
    }

    if (this.dryRun) {
      return {
        agent: 'Orchestrator',
        status: 'SUCCESS',
        data: { type: 'dry-run', command, message: '[DRY RUN] Commande non executee' },
      };
    }

    await this.logger.info('Terminal', `Execution: ${command}`);
    const result = await this.tools.terminal.runCommand(command);

    return {
      agent: 'Orchestrator',
      status: result.success ? 'SUCCESS' : 'FAILED',
      data: { type: 'run', ...result },
      error: result.success ? undefined : result.stderr,
    };
  }

  // Commande "apply"
  async handleApply(args, options = {}) {
    const filePath = args[0];
    const code = options.code || options.content;

    if (!filePath || !code) {
      return { agent: 'Orchestrator', status: 'FAILED', error: 'Fichier et code requis pour apply' };
    }

    let oldContent = '';
    try {
      const existing = await this.tools.fs.readFile(filePath);
      oldContent = existing.content;
    } catch {
      // Fichier nouveau
    }

    if (this.dryRun) {
      return {
        agent: 'Orchestrator',
        status: 'SUCCESS',
        data: {
          type: 'dry-run',
          file: filePath,
          message: '[DRY RUN] Fichier non modifie',
          oldContent: oldContent.slice(0, 1000),
          newContent: code.slice(0, 1000),
        },
      };
    }

    if (!this.autoConfirm) {
      const confirmed = await showDiffAndConfirm(filePath, oldContent, code);
      if (!confirmed) {
        return { agent: 'Orchestrator', status: 'FAILED', error: 'Modification annulee par l\'utilisateur' };
      }
    }

    await this.tools.fs.writeFile(filePath, code);
    await this.logger.info('FileManager', `Fichier ecrit: ${filePath}`);

    return {
      agent: 'Orchestrator',
      status: 'SUCCESS',
      data: { type: 'apply', file: filePath, written: true },
    };
  }

  // Phase 4 : Mode autonome
  async handleWatch(options = {}) {
    await this.autonomous.start(options);
    return {
      agent: 'Autonomous',
      status: 'SUCCESS',
      data: { type: 'watch', message: 'Mode autonome termine' },
    };
  }

  // Requete en langage naturel
  async handleFreeInput(input, extra = '') {
    const fullInput = extra ? `${input} ${extra}` : input;

    // Enrichir avec contexte mémoire + RAG automatique
    const memCtx = this.memory.buildContext();
    let projectContext = memCtx.summary;
    if (this.memory.fileIndex) {
      projectContext += '\n' + this.indexer.buildTextSummary();
    }

    // Injection RAG : fichiers pertinents pour la requête
    let ragContext = '';
    try {
      ragContext = await this.contextBuilder.build(fullInput, { maxTokens: 4000 });
    } catch { /* pas d'index, ignorer */ }

    const prompt = `Tu es l'orchestrateur de Codapp. L'utilisateur demande :
"${fullInput}"

Contexte du projet :
${projectContext}
${ragContext ? '\n' + ragContext : ''}

Commandes disponibles : explain, scan, create, refactor, fix, diagnose, read, run, search, index, plan.

Détermine la commande la plus adaptée et ses paramètres.`;

    try {
      const parsed = await this.llm.askJson(prompt,
        'Tu es un routeur de commandes. Réponds UNIQUEMENT en JSON valide sans texte autour.',
      );
      if (parsed?.command) {
        await this.logger.info('Orchestrator', `Routing: "${fullInput}" → ${parsed.command}`, { reasoning: parsed.reasoning });
        return await this.handleCommand(parsed.command, [parsed.args?.target || ''], parsed.args || {});
      }
    } catch { /* fallback */ }

    // Fallback : réponse directe enrichie avec RAG
    const systemPrompt = `Tu es Codapp, un assistant développeur IA expert. Réponds en français de manière précise et structurée.
${projectContext}
${ragContext}`;

    const response = await this.llm.ask(fullInput, systemPrompt);

    return {
      agent: 'Orchestrator',
      status: 'SUCCESS',
      data: { type: 'chat', response: response.content, usage: response.usage },
    };
  }

  _buildTask(action, args, options) {
    const target = args[0] || options.target || '';
    return {
      action,
      target,
      description: options.description || args.slice(1).join(' '),
      errorLog: options.errorLog || '',
      content: options.content || '',
      context: options.context || '',
    };
  }
}
