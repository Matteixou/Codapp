/**
 * AgentLoop — Boucle ReAct autonome avec tool calling
 *
 * Optimisé pour les petits modèles locaux (qwen2.5-coder, mistral 7B) :
 *  - System prompt ultra-structuré avec exemples (few-shot)
 *  - Instruction explicite sur le format de chaque outil
 *  - Retry si tool call malformé
 *  - Injection automatique de contexte RAG
 *  - Limite d'itérations adaptée au profil du modèle
 */

import { ContextBuilder } from './contextBuilder.js';

// ---- Prompt système de base ----
function buildSystemPrompt(profile, projectSummary = '') {
  const thinking = profile?.thinkingHint
    ? '\nAvant chaque action, réfléchis étape par étape à ce que tu dois faire.\n'
    : '';

  const structured = profile?.systemStyle === 'structured'
    ? '\nRègle absolue : utilise TOUJOURS les outils disponibles pour lire/explorer le code avant de répondre. Ne suppose jamais le contenu d\'un fichier sans l\'avoir lu.\n'
    : '';

  return `Tu es Codapp, un assistant développeur IA expert et autonome.
Tu travailles sur un projet Node.js et tu as accès à des outils puissants.
${thinking}${structured}
Tes responsabilités :
- Lire les fichiers AVANT de proposer des modifications (utilise read_file)
- Explorer la structure si tu ne connais pas un fichier (utilise list_directory)
- Rechercher le code pertinent (utilise search_code)
- Exécuter des commandes quand nécessaire (utilise run_command)
- Écrire ou modifier des fichiers avec le contenu COMPLET (utilise write_file)
- Consulter git pour comprendre les changements récents (utilise git_status, git_diff)

Règles de communication :
- Réponds toujours en français
- Sois précis et concis dans ta réponse finale
- Quand tu modifies du code, explique ce que tu as changé et pourquoi
- Structure ta réponse finale : ce qui a été fait, les fichiers modifiés, les points d'attention
${projectSummary ? '\n' + projectSummary : ''}`;
}

// ---- Définitions des outils ----
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Lire le contenu complet d\'un fichier. UTILISE cet outil avant toute modification.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Chemin relatif depuis la racine du projet. Exemple : "core/orchestrator.js" ou "package.json"',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Écrire ou remplacer un fichier. Donne TOUJOURS le contenu complet du fichier, jamais de "...".',
      parameters: {
        type: 'object',
        properties: {
          path:    { type: 'string', description: 'Chemin relatif du fichier à écrire' },
          content: { type: 'string', description: 'Contenu COMPLET du fichier (pas de troncature)' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: 'Lister les fichiers et dossiers d\'un répertoire pour explorer la structure du projet.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Chemin du dossier. Laisse vide ou "." pour la racine. Exemple : "core", "agents", "tools"',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Chercher un terme, nom de fonction, classe ou pattern dans tout le code source.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Terme ou expression à chercher. Exemple : "handleCommand", "import express"' },
          path:  { type: 'string', description: 'Limiter la recherche à un dossier spécifique (optionnel). Exemple : "core"' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Exécuter une commande shell. Utilise pour : npm test, npm run build, node script.js, git log, etc.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Commande à exécuter. Exemple : "npm test", "node --version"' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'Voir les fichiers modifiés, ajoutés ou supprimés depuis le dernier commit.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Voir le diff détaillé des modifications non commitées d\'un fichier ou du projet entier.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Fichier spécifique (optionnel, laisse vide pour tout le projet)' },
        },
        required: [],
      },
    },
  },
];

export class AgentLoop {
  constructor(llm, tools) {
    this.llm   = llm;
    this.tools = tools;
    this.contextBuilder = new ContextBuilder(
      tools.fs?.projectRoot || process.cwd(),
      null, // indexer injecté via setIndexer()
      null,
    );
  }

  setIndexer(indexer) {
    this.contextBuilder.indexer = indexer;
  }

  // ---- Exécution d'un outil ----
  async _executeTool(name, args) {
    try {
      switch (name) {
        case 'read_file': {
          const r = await this.tools.fs.readFile(args.path);
          const content = r.content ?? '';
          // Limiter à 6000 chars pour éviter de saturer le contexte
          if (content.length > 6000) {
            return content.slice(0, 3000) + '\n\n... [milieu tronqué] ...\n\n' + content.slice(-2000);
          }
          return content;
        }
        case 'write_file': {
          await this.tools.fs.writeFile(args.path, args.content);
          return `✓ Fichier écrit avec succès : ${args.path} (${args.content.length} caractères)`;
        }
        case 'list_directory': {
          const r = await this.tools.fs.scanDirectory(args.path || '.');
          const items = Array.isArray(r) ? r : (r.files || []);
          return items.slice(0, 60).join('\n') || '(dossier vide)';
        }
        case 'search_code': {
          const r = await this.tools.search.searchInFiles(args.query, { path: args.path });
          const hits = (Array.isArray(r) ? r : []).slice(0, 10);
          if (!hits.length) return 'Aucun résultat pour : ' + args.query;
          return hits.map(h => `${h.file}:${h.line ?? ''}\n  ${(h.content ?? '').trim()}`).join('\n---\n');
        }
        case 'run_command': {
          const r = await this.tools.terminal.runCommand(args.command);
          const out = (r.stdout || '').trim().slice(0, 3000);
          const err = (r.stderr || '').trim().slice(0, 1000);
          return out + (err ? '\n[stderr]\n' + err : '') || '(aucune sortie)';
        }
        case 'git_status': {
          const r = await this.tools.git.status();
          return (r.stdout || r.output || 'Aucun changement détecté').trim();
        }
        case 'git_diff': {
          const r = await this.tools.git.diff(args.file || '');
          return (r.stdout || r.output || 'Pas de différences').slice(0, 4000).trim();
        }
        default:
          return `Outil inconnu : "${name}". Outils disponibles : read_file, write_file, list_directory, search_code, run_command, git_status, git_diff`;
      }
    } catch (err) {
      return `[Erreur lors de l'exécution de ${name}] ${err.message}`;
    }
  }

  /**
   * Lance la boucle agentique.
   *
   * @param {string}   userRequest  - Demande en langage naturel
   * @param {Function} onStep       - Callback pour chaque action (streaming UI)
   * @param {object}   options
   * @param {string}   options.projectSummary - Résumé de la structure du projet
   * @returns {{ answer: string, steps: Array, iterations: number }}
   */
  async run(userRequest, onStep = null, options = {}) {
    const profile    = this.llm.profile || {};
    const maxIter    = profile.maxIterations || 12;
    const retryBadJson = profile.retryOnBadJson !== false;

    // Construire le contexte RAG si possible
    let projectSummary = options.projectSummary || '';
    if (!projectSummary && this.contextBuilder) {
      try {
        projectSummary = this.contextBuilder.buildStructureSummary();
      } catch { /* pas d'index */ }
    }

    const systemPrompt = buildSystemPrompt(profile, projectSummary);
    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: userRequest },
    ];

    const steps      = [];
    let iterations   = 0;
    let badJsonCount = 0;

    while (iterations < maxIter) {
      iterations++;

      let response;
      try {
        response = await this.llm.chatWithTools(messages, TOOL_DEFINITIONS);
      } catch (err) {
        if (onStep) onStep({ type: 'error', error: err.message });
        return { answer: `Erreur lors de l'appel LLM : ${err.message}`, steps, iterations };
      }

      // Réponse finale (pas d'outil)
      if (!response.toolCalls || response.toolCalls.length === 0) {
        const answer = response.content || '(pas de réponse)';
        if (onStep) onStep({ type: 'done', answer });
        return { answer, steps, iterations };
      }

      // Ajouter le message assistant
      messages.push({
        role:       'assistant',
        content:    response.content || null,
        tool_calls: response.toolCalls,
      });

      // Exécuter chaque outil
      for (const call of response.toolCalls) {
        const name = call.function?.name ?? 'unknown';
        let args = {};

        try {
          args = JSON.parse(call.function?.arguments || '{}');
        } catch {
          // JSON malformé — réessayer si le modèle en est capable
          if (retryBadJson && badJsonCount < 2) {
            badJsonCount++;
            messages.push({
              role: 'tool', tool_call_id: call.id,
              content: 'Erreur : arguments JSON malformés. Reformule ton appel d\'outil avec un JSON valide.',
            });
            continue;
          }
          args = {};
        }

        if (onStep) onStep({ type: 'tool', tool: name, args });

        const result = await this._executeTool(name, args);

        const stepSummary = { tool: name, args, result: result.slice(0, 400) };
        steps.push(stepSummary);

        if (onStep) onStep({ type: 'tool_result', tool: name, result: result.slice(0, 400) });

        messages.push({
          role:         'tool',
          tool_call_id: call.id,
          content:      result,
        });
      }
    }

    // Sécurité : forcer une réponse finale
    messages.push({
      role: 'user',
      content: 'Tu as atteint la limite d\'itérations. Résume ce que tu as accompli et donne ta réponse finale.',
    });

    try {
      const final = await this.llm.chat(messages);
      if (onStep) onStep({ type: 'done', answer: final.content });
      return { answer: final.content, steps, iterations };
    } catch {
      const summary = `Limite atteinte (${maxIter} itérations).\nActions effectuées :\n` +
        steps.map(s => `- ${s.tool}(${JSON.stringify(s.args).slice(0, 80)})`).join('\n');
      if (onStep) onStep({ type: 'done', answer: summary });
      return { answer: summary, steps, iterations };
    }
  }
}
