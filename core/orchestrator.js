import { LLMClient } from '../llm/client.js';
import { FsTool } from '../tools/fsTool.js';
import { TerminalTool } from '../tools/terminalTool.js';
import { GitTool } from '../tools/gitTool.js';
import { MemoryManager } from '../memory/memoryManager.js';
import { Logger } from './logger.js';
import { askConfirmation, showDiffAndConfirm } from './confirm.js';
import { AnalyzerAgent } from '../agents/analyzer.js';
import { GeneratorAgent } from '../agents/generator.js';
import { DebuggerAgent } from '../agents/debugger.js';
import { FileManagerAgent } from '../agents/fileManager.js';

export class Orchestrator {
  constructor(projectRoot, options = {}) {
    this.projectRoot = projectRoot;
    this.dryRun = options.dryRun || false;
    this.autoConfirm = options.autoConfirm || false;

    this.llm = new LLMClient();
    this.memory = new MemoryManager(projectRoot);
    this.logger = new Logger(projectRoot);

    // Init tools
    this.tools = {
      fs: new FsTool(projectRoot),
      terminal: new TerminalTool(projectRoot),
      git: new GitTool(projectRoot),
    };

    // Init agents
    this.agents = {
      analyzer: new AnalyzerAgent(this.llm, this.tools),
      generator: new GeneratorAgent(this.llm, this.tools),
      debugger: new DebuggerAgent(this.llm, this.tools),
      fileManager: new FileManagerAgent(this.llm, this.tools),
    };
  }

  async init() {
    await this.memory.init();
    await this.logger.info('Orchestrator', 'Codapp initialise', {
      projectRoot: this.projectRoot,
      dryRun: this.dryRun,
    });
  }

  // Analyse la requete utilisateur et determine l'agent + action
  async routeRequest(command) {
    const routing = {
      explain: { agent: 'analyzer', action: 'explain' },
      scan: { agent: 'analyzer', action: 'scan' },
      create: { agent: 'generator', action: 'create' },
      refactor: { agent: 'generator', action: 'refactor' },
      fix: { agent: 'debugger', action: 'fix' },
      diagnose: { agent: 'debugger', action: 'diagnose' },
      read: { agent: 'fileManager', action: 'read' },
      write: { agent: 'fileManager', action: 'write' },
      // Phase 2 : commandes avancees
      ask: null,
      run: null,
      apply: null,
    };

    return routing[command] || null;
  }

  async handleCommand(command, args = [], options = {}) {
    const startTime = Date.now();

    // Commandes speciales Phase 2
    if (command === 'ask') {
      return this.handleFreeInput(args.join(' '));
    }
    if (command === 'run') {
      return this.handleRun(args, options);
    }
    if (command === 'apply') {
      return this.handleApply(args, options);
    }

    const route = await this.routeRequest(command);

    if (!route) {
      return await this.handleFreeInput(command, args.join(' '));
    }

    const agent = this.agents[route.agent];
    const task = this._buildTask(route.action, args, options);

    // Log
    await this.logger.info('Orchestrator', `Commande: ${command}`, { agent: route.agent, args });

    this.memory.addShortTerm({
      action: command,
      agent: route.agent,
      args,
    });

    const result = await agent.execute(task);
    const duration = Date.now() - startTime;

    // Log agent action
    await this.logger.logAgentAction(route.agent, command, args, result, duration);

    this.memory.addShortTerm({
      action: `${command}_result`,
      status: result.status,
      summary: result.data?.type || result.error,
    });

    await this.memory.save();
    return result;
  }

  // Pipeline multi-agents : enchaine analyse -> generation -> application
  async handlePipeline(steps) {
    await this.logger.info('Orchestrator', `Pipeline demarre avec ${steps.length} etapes`);

    const results = [];
    let context = '';

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      await this.logger.info('Orchestrator', `Etape ${i + 1}/${steps.length}: ${step.command}`);

      // Injecte le contexte des etapes precedentes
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

      // Construit le contexte pour l'etape suivante
      context += `\n--- Resultat etape ${i + 1} (${step.command}) ---\n`;
      context += JSON.stringify(result.data, null, 2).slice(0, 2000);
    }

    return {
      agent: 'Orchestrator',
      status: 'SUCCESS',
      data: {
        type: 'pipeline',
        stepsCompleted: results.length,
        results,
      },
    };
  }

  // Commande "run" : execute une commande terminal avec securite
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

  // Commande "apply" : ecrit du code genere dans un fichier avec confirmation
  async handleApply(args, options = {}) {
    const filePath = args[0];
    const code = options.code || options.content;

    if (!filePath || !code) {
      return { agent: 'Orchestrator', status: 'FAILED', error: 'Fichier et code requis pour apply' };
    }

    // Dry run : montre le diff sans appliquer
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

    // Confirmation avec diff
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

  // Gere une requete en langage naturel
  async handleFreeInput(input, extra = '') {
    const fullInput = extra ? `${input} ${extra}` : input;

    const prompt = `Tu es l'orchestrateur de Codapp. L'utilisateur demande:
"${fullInput}"

Les commandes disponibles sont: explain, scan, create, refactor, fix, diagnose, read, run.

Determine:
1. La commande la plus adaptee
2. Les parametres necessaires

Reponds uniquement en JSON:
{
  "command": "la_commande",
  "args": { "target": "fichier_ou_chemin", "description": "si necessaire" },
  "reasoning": "explication courte"
}`;

    try {
      const response = await this.llm.ask(prompt);
      const jsonMatch = response.content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        await this.logger.info('Orchestrator', `Routing libre: "${fullInput}" -> ${parsed.command}`, { reasoning: parsed.reasoning });
        return await this.handleCommand(parsed.command, [parsed.args.target], parsed.args);
      }
    } catch {
      // Fallback
    }

    const context = this.memory.buildContext();
    const response = await this.llm.ask(fullInput, `Tu es Codapp, un assistant developpeur IA. Contexte: ${context.summary}`);

    return {
      agent: 'Orchestrator',
      status: 'SUCCESS',
      data: {
        type: 'chat',
        response: response.content,
        usage: response.usage,
      },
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
