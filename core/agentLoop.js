/**
 * AgentLoop — Boucle ReAct autonome avec tool calling Mistral
 *
 * Principe : Think → Act (outil) → Observe → Think → ...
 * L'agent décide lui-même quels outils utiliser et s'arrête
 * quand il peut répondre sans appel d'outil supplémentaire.
 */

const MAX_ITERATIONS = 15;

const SYSTEM_PROMPT = `Tu es Codapp, un assistant développeur IA autonome et expert.
Tu as accès à des outils puissants pour explorer, lire, modifier le code, exécuter des commandes et interagir avec git.
Utilise ces outils de manière proactive et autonome pour accomplir ce que l'utilisateur demande.

Règles :
- Lis toujours les fichiers pertinents AVANT de proposer des modifications
- Vérifie le contexte avec list_directory ou search_code si tu as un doute
- Quand tu modifies un fichier, donne le contenu complet (pas de "...")
- Réponds en français, de manière claire et structurée
- Indique ce que tu as fait et pourquoi à la fin`;

// ---- Définitions des outils (format OpenAI / Mistral) ----
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Lire le contenu complet d\'un fichier du projet',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Chemin relatif du fichier depuis la racine du projet' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Écrire ou modifier un fichier (contenu complet requis)',
      parameters: {
        type: 'object',
        properties: {
          path:    { type: 'string', description: 'Chemin relatif du fichier' },
          content: { type: 'string', description: 'Nouveau contenu complet du fichier' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: 'Lister les fichiers et dossiers d\'un répertoire',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Chemin du dossier (laisser vide pour la racine)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Rechercher un terme, pattern ou regex dans les fichiers source',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Terme ou expression régulière à rechercher' },
          path:  { type: 'string', description: 'Limiter la recherche à ce dossier (optionnel)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Exécuter une commande shell (npm test, npm run build, node script.js…)',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Commande à exécuter' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'Voir l\'état git du projet (fichiers modifiés, non suivis, staged)',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Voir les différences git d\'un fichier ou de tout le projet',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Fichier spécifique (optionnel, vide = tout le projet)' },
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
  }

  // ---- Exécution d'un outil ----
  async _executeTool(name, args) {
    try {
      switch (name) {
        case 'read_file': {
          const r = await this.tools.fs.readFile(args.path);
          return r.content ?? '';
        }
        case 'write_file': {
          await this.tools.fs.writeFile(args.path, args.content);
          return `✓ Fichier écrit : ${args.path}`;
        }
        case 'list_directory': {
          const r = await this.tools.fs.scanDirectory(args.path || '.');
          return JSON.stringify(r, null, 2).slice(0, 3000);
        }
        case 'search_code': {
          const r = await this.tools.search.searchInFiles(args.query, { path: args.path });
          const hits = (Array.isArray(r) ? r : []).slice(0, 12);
          return hits.length
            ? hits.map(h => `${h.file}:${h.line ?? ''}\n${h.content ?? ''}`).join('\n---\n')
            : 'Aucun résultat.';
        }
        case 'run_command': {
          const r = await this.tools.terminal.runCommand(args.command);
          const out = (r.stdout || '').trim();
          const err = (r.stderr || '').trim();
          return (out + (err ? '\n[stderr]\n' + err : '')) || '(pas de sortie)';
        }
        case 'git_status': {
          const r = await this.tools.git.status();
          return r.stdout || r.output || '';
        }
        case 'git_diff': {
          const r = await this.tools.git.diff(args.file || '');
          return (r.stdout || r.output || '').slice(0, 4000) || 'Pas de différences.';
        }
        default:
          return `Outil inconnu : ${name}`;
      }
    } catch (err) {
      return `[Erreur outil ${name}] ${err.message}`;
    }
  }

  /**
   * Lance la boucle agentique.
   *
   * @param {string}   userRequest - La demande de l'utilisateur
   * @param {Function} onStep      - Callback appelé à chaque action d'outil
   *                                 onStep({ type, tool?, args?, result?, answer? })
   * @returns {Promise<{ answer: string, steps: Array, iterations: number }>}
   */
  async run(userRequest, onStep = null) {
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user',   content: userRequest },
    ];

    const steps = [];
    let iterations = 0;

    while (iterations < MAX_ITERATIONS) {
      iterations++;

      const response = await this.llm.chatWithTools(messages, TOOL_DEFINITIONS);

      // Aucun appel d'outil → réponse finale
      if (!response.toolCalls || response.toolCalls.length === 0) {
        if (onStep) onStep({ type: 'done', answer: response.content });
        return { answer: response.content, steps, iterations };
      }

      // Ajouter le message assistant avec les tool_calls
      messages.push({
        role: 'assistant',
        content: response.content || null,
        tool_calls: response.toolCalls,
      });

      // Exécuter chaque appel d'outil
      for (const call of response.toolCalls) {
        const name = call.function?.name ?? 'unknown';
        let args = {};
        try {
          args = JSON.parse(call.function?.arguments || '{}');
        } catch { /* args invalides */ }

        if (onStep) onStep({ type: 'tool', tool: name, args });

        const result = await this._executeTool(name, args);

        steps.push({ tool: name, args, result: result.slice(0, 300) });

        if (onStep) onStep({ type: 'tool_result', tool: name, result: result.slice(0, 300) });

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result,
        });
      }
    }

    // Sécurité : max itérations atteint
    const summary = `Limite d'itérations atteinte (${MAX_ITERATIONS}).\n` +
      steps.map(s => `- ${s.tool}(${JSON.stringify(s.args)})`).join('\n');
    if (onStep) onStep({ type: 'done', answer: summary });
    return { answer: summary, steps, iterations };
  }
}
