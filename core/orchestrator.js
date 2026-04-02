import { LLMClient } from '../llm/client.js';
import { FsTool } from '../tools/fsTool.js';
import { TerminalTool } from '../tools/terminalTool.js';
import { GitTool } from '../tools/gitTool.js';
import { MemoryManager } from '../memory/memoryManager.js';
import { AnalyzerAgent } from '../agents/analyzer.js';
import { GeneratorAgent } from '../agents/generator.js';
import { DebuggerAgent } from '../agents/debugger.js';
import { FileManagerAgent } from '../agents/fileManager.js';

export class Orchestrator {
  constructor(projectRoot) {
    this.projectRoot = projectRoot;
    this.llm = new LLMClient();
    this.memory = new MemoryManager(projectRoot);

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
  }

  // Analyse la requete utilisateur et determine l'agent + action
  async routeRequest(command, args) {
    const routing = {
      explain: { agent: 'analyzer', action: 'explain' },
      scan: { agent: 'analyzer', action: 'scan' },
      create: { agent: 'generator', action: 'create' },
      refactor: { agent: 'generator', action: 'refactor' },
      fix: { agent: 'debugger', action: 'fix' },
      diagnose: { agent: 'debugger', action: 'diagnose' },
      read: { agent: 'fileManager', action: 'read' },
      write: { agent: 'fileManager', action: 'write' },
    };

    return routing[command] || null;
  }

  async handleCommand(command, args = [], options = {}) {
    const route = await this.routeRequest(command);

    if (!route) {
      // Commande libre : on demande au LLM de router
      return await this.handleFreeInput(command, args.join(' '));
    }

    const agent = this.agents[route.agent];
    const task = this._buildTask(route.action, args, options);

    // Log en memoire
    this.memory.addShortTerm({
      action: command,
      agent: route.agent,
      args,
    });

    const result = await agent.execute(task);

    // Sauvegarde du resultat en memoire
    this.memory.addShortTerm({
      action: `${command}_result`,
      status: result.status,
      summary: result.data?.type || result.error,
    });

    await this.memory.save();
    return result;
  }

  // Gere une requete en langage naturel
  async handleFreeInput(input, extra = '') {
    const fullInput = extra ? `${input} ${extra}` : input;

    const prompt = `Tu es l'orchestrateur de Codapp. L'utilisateur demande:
"${fullInput}"

Les commandes disponibles sont: explain, scan, create, refactor, fix, diagnose, read.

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
        return await this.handleCommand(parsed.command, [parsed.args.target], parsed.args);
      }
    } catch {
      // Fallback : reponse directe du LLM
    }

    // Fallback : question-reponse simple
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
