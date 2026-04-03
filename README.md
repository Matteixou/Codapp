# ⚡ Codapp — AI Developer Assistant

Un assistant développeur IA **multi-agents**, **autonome** et **open-source** qui tourne entièrement sur votre machine. Interface web, CLI, extension VS Code — alimenté par Mistral AI ou Ollama (gratuit, illimité, local).

---

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Architecture](#architecture)
- [Installation](#installation)
- [Configuration](#configuration)
- [Utilisation — Interface Web](#utilisation--interface-web)
- [Utilisation — CLI](#utilisation--cli)
- [Agents disponibles](#agents-disponibles)
- [Boucle agentique ReAct](#boucle-agentique-react)
- [Mémoire et contexte](#mémoire-et-contexte)
- [Ollama — mode 100% gratuit](#ollama--mode-100-gratuit)
- [Extension VS Code](#extension-vs-code)
- [Structure du projet](#structure-du-projet)
- [Roadmap — V2](#roadmap--v2)

---

## Fonctionnalités

| Catégorie | Fonctionnalité |
|-----------|----------------|
| **Interface** | Web dark theme (GitHub), CLI, VS Code extension |
| **Streaming** | Réponses token par token via SSE |
| **Agent autonome** | Boucle ReAct avec 7 outils (lire, écrire, chercher, exécuter, git…) |
| **Multi-tours** | Conversation avec mémoire du contexte précédent |
| **RAG** | Injection automatique des fichiers pertinents dans chaque requête |
| **Syntax highlighting** | Prism.js — JS, TS, Python, JSON, Bash |
| **Historique persistant** | Chat sauvegardé localement, restauré au rechargement |
| **Export** | Conversation exportable en Markdown |
| **Autocomplétion** | Chemins de fichiers suggérés pendant la saisie |
| **Mémoire** | Court terme (session), long terme (persistant), index projet |
| **Sécurité** | Matrice de permissions SAFE/CONFIRM/BLOCKED, isolation de chemin |
| **Multi-modèles** | Mistral AI, Ollama, Groq — changement à chaud dans l'UI |

---

## Architecture

```
Utilisateur
    │
    ▼
┌──────────────────────────────────────────────┐
│              Interface Web / CLI              │
│        Express + WebSocket + SPA              │
└──────────────┬───────────────────────────────┘
               │
               ▼
┌──────────────────────────────────────────────┐
│                 Orchestrator                  │
│  Routing · Permissions · Mémoire · RAG        │
└──────┬───────────────────────────────────────┘
       │
       ├──── AgentLoop (ReAct autonome)
       │         └── 7 outils : fs, search, terminal, git…
       │
       ├──── Agents spécialisés
       │         ├── Analyzer    (expliquer, scanner)
       │         ├── Generator   (créer, refactoriser)
       │         ├── Debugger    (corriger, diagnostiquer)
       │         ├── Tester      (générer des tests)
       │         ├── Optimizer   (performance, audit)
       │         └── FileManager (lire, écrire)
       │
       ├──── LLM Client (Mistral / Ollama)
       │         ├── chat()          — appel standard
       │         ├── stream()        — streaming SSE
       │         ├── chatWithTools() — tool calling
       │         └── askJson()       — JSON garanti avec retry
       │
       ├──── ContextBuilder (RAG)
       │         └── Injecte automatiquement les fichiers pertinents
       │
       └──── MemoryManager
                 ├── shortTerm[]   — session courante
                 ├── longTerm[]    — persistant avec TTL
                 ├── projectMemory — infos projet
                 └── fileIndex     — index statique complet
```

---

## Installation

**Prérequis :** Node.js 18+

```bash
# Cloner le projet
git clone https://github.com/votre-user/codapp.git
cd codapp

# Installer les dépendances
npm install
```

---

## Configuration

### Option A — Mistral AI (payant à la consommation)

Créer un fichier `.env` à la racine :

```env
MISTRAL_API_KEY=votre_cle_api_mistral
CODAPP_MODEL=mistral-small-latest
```

Obtenir une clé : [console.mistral.ai](https://console.mistral.ai) → API Keys

### Option B — Ollama (gratuit, illimité, local)

```bash
# 1. Installer Ollama : ollama.com/download
# 2. Télécharger un modèle
ollama pull qwen2.5-coder:7b   # recommandé pour 16 Go RAM

# 3. Configurer .env
MISTRAL_API_KEY=ollama
CODAPP_MODEL=qwen2.5-coder:7b
CODAPP_BASE_URL=http://localhost:11434/v1
```

| RAM disponible | Modèle recommandé | Niveau |
|---------------|-------------------|--------|
| 8 Go          | `mistral:7b`      | Bon |
| 16 Go         | `qwen2.5-coder:7b` | Très bon |
| 32 Go+        | `qwen2.5-coder:14b` | Excellent |

---

## Utilisation — Interface Web

```bash
# Terminal 1 (si Ollama)
ollama serve

# Terminal 2
npm run web
# → http://localhost:3000
```

### Fonctionnalités de l'interface

- **Sidebar gauche** — Actions rapides, arbre de fichiers cliquable, état de la mémoire
- **Zone chat** — Messages avec syntax highlighting, timestamps, badges d'agent
- **Barre d'entrée** — `Enter` pour envoyer, `Shift+Enter` pour retour à la ligne
- **↑ / ↓** — Naviguer dans l'historique des messages envoyés
- **Autocomplétion** — Tapez un chemin (`core/...`) pour voir les suggestions
- **⚙ Config** — Changer de modèle, clé API, dossier projet à chaud
- **⬇ Export** — Exporter la conversation en fichier Markdown

### Routage automatique

| Ce que vous tapez | Ce qui se passe |
|-------------------|-----------------|
| `explain core/orchestrator.js` | Agent Analyzer |
| `fix agents/analyzer.js` | Agent Debugger |
| `test tools/fsTool.js` | Agent Tester |
| `optimize llm/client.js` | Agent Optimizer |
| `index` | Indexation complète du projet |
| `search handleCommand` | Recherche dans le code |
| N'importe quelle phrase | Agent autonome ReAct |

---

## Utilisation — CLI

```bash
# Expliquer un fichier
codapp explain src/app.js

# Corriger un bug
codapp fix src/server.js --error "TypeError: Cannot read property"

# Générer des tests
codapp test src/utils.js

# Optimiser
codapp optimize src/database.js

# Question en langage naturel
codapp ask "Comment fonctionne le système de mémoire ?"

# Indexer le projet (améliore la qualité des réponses)
codapp index

# Recherche dans le code
codapp search "handleCommand"

# Mode autonome (surveille les changements de fichiers)
codapp watch

# Pipeline multi-agents
codapp plan "Ajouter un système de cache Redis"
```

---

## Agents disponibles

### Analyzer
Analyse en profondeur un fichier ou un projet entier.
- `explain <fichier>` — Explication détaillée avec dépendances et points d'attention
- `scan <dossier>` — Vue d'ensemble de l'architecture

### Generator
Génère et refactorise du code propre et maintenable.
- `create <fichier> --description "..."` — Créer un nouveau fichier
- `refactor <fichier>` — Refactoriser sans casser les fonctionnalités

### Debugger
Identifie et corrige les bugs à la racine.
- `fix <fichier>` — Correction automatique
- `diagnose <fichier>` — Analyse sans modification

### Tester
Génère des tests complets avec cas nominaux, limites et erreurs.
- `test <fichier>` — Tests unitaires adaptés au framework détecté
- `runtest` — Exécuter les tests existants

### Optimizer
Détecte les problèmes de performance et propose des optimisations mesurables.
- `optimize <fichier>` — Optimisation avec changelog
- `audit <dossier>` — Audit performance complet
- `complexity <fichier>` — Analyse de complexité cyclomatique

### FileManager
Opérations fichiers directes.
- `read <fichier>` — Lire un fichier
- `write <fichier>` — Écrire un fichier

---

## Boucle agentique ReAct

Quand vous posez une question en langage naturel, l'agent **ReAct** entre en action :

```
Utilisateur : "Pourquoi le streaming ne fonctionne pas ?"

Agent :
  1. 🔍 search_code("stream")              → trouve llm/client.js
  2. 📖 read_file("llm/client.js")         → lit le code
  3. 📖 read_file("server/server.js")      → lit les routes
  4. 📊 git_diff("llm/client.js")          → vérifie les changements récents
  ↓
  Réponse finale avec explication précise + code corrigé
```

L'agent dispose de **7 outils** :

| Outil | Description |
|-------|-------------|
| `read_file` | Lire le contenu d'un fichier |
| `write_file` | Écrire un fichier (contenu complet) |
| `list_directory` | Lister un répertoire |
| `search_code` | Rechercher dans le code source |
| `run_command` | Exécuter une commande shell |
| `git_status` | Voir les fichiers modifiés |
| `git_diff` | Voir le diff détaillé |

---

## Mémoire et contexte

Codapp maintient 3 niveaux de mémoire :

```
┌─────────────────────────────────────┐
│  Court terme (session)              │
│  50 actions récentes en RAM         │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│  Long terme (persistant)            │
│  .codapp/context.json               │
│  200 entrées avec TTL optionnel     │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│  Index projet (RAG)                 │
│  .codapp/index.json                 │
│  Imports, exports, classes, fonctions│
│  Généré par : codapp index          │
└─────────────────────────────────────┘
```

**Conseil** : lancez `codapp index` (ou cliquez **Indexer** dans l'UI) une fois pour activer le RAG. Les réponses seront significativement plus précises.

---

## Ollama — mode 100% gratuit

```bash
# Installation
# → ollama.com/download (Windows/Mac/Linux)

# Modèles recommandés pour le code
ollama pull qwen2.5-coder:7b    # 4.5 Go — 16 Go RAM
ollama pull qwen2.5-coder:14b   # 9 Go   — 32 Go RAM
ollama pull deepseek-coder-v2   # 8.9 Go — 16 Go RAM

# Démarrage
ollama serve

# Vérifier les modèles installés
ollama list
```

Une fois Ollama démarré, l'interface web détecte automatiquement les modèles disponibles dans le panel ⚙ Configuration.

---

## Extension VS Code

```bash
cd vscode-extension
npm install
# Ouvrir dans VS Code → F5 pour lancer en mode développement
```

**Commandes disponibles dans VS Code :**
- `Codapp: Explain` — Expliquer le fichier ouvert
- `Codapp: Fix` — Corriger le fichier ouvert
- `Codapp: Generate Tests` — Générer des tests
- `Codapp: Optimize` — Optimiser le fichier
- `Codapp: Scan Project` — Scanner le projet
- Et plus…

---

## Structure du projet

```
codapp/
├── bin/
│   └── codapp.js              # Point d'entrée CLI
├── cli/
│   └── index.js               # 17 commandes CLI (Commander.js)
├── core/
│   ├── orchestrator.js        # Cerveau central — routing, permissions
│   ├── agentLoop.js           # Boucle ReAct autonome (tool calling)
│   ├── contextBuilder.js      # RAG — injection fichiers pertinents
│   ├── modelProfiles.js       # Paramètres optimaux par modèle
│   ├── planner.js             # Plan-then-execute
│   ├── indexer.js             # Analyse statique du projet
│   ├── tokenManager.js        # Optimisation du contexte
│   ├── memoryManager.js       # Mémoire court/long terme
│   ├── permissions.js         # Matrice SAFE/CONFIRM/BLOCKED
│   ├── configManager.js       # Résolution clé API (.env, global)
│   ├── logger.js              # Logs JSON horodatés
│   ├── confirm.js             # Confirmations CLI avec diff
│   └── autonomous.js          # Mode veille (fs.watch)
├── agents/
│   ├── baseAgent.js           # Protocole JSON strict
│   ├── analyzer.js            # Analyse de code
│   ├── generator.js           # Génération de code
│   ├── debugger.js            # Correction de bugs
│   ├── fileManager.js         # Opérations fichiers
│   ├── tester.js              # Génération de tests
│   └── optimizer.js           # Optimisation performance
├── llm/
│   └── client.js              # Client Mistral/Ollama
│                              # chat, stream, chatWithTools, askJson
├── tools/
│   ├── fsTool.js              # Système de fichiers sécurisé
│   ├── terminalTool.js        # Terminal avec liste noire
│   ├── gitTool.js             # Opérations Git
│   └── searchTool.js          # Recherche dans le code
├── memory/
│   └── memoryManager.js       # Persistance mémoire
├── prompts/
│   ├── analyzer.txt           # System prompt Analyzer
│   ├── generator.txt          # System prompt Generator
│   ├── debugger.txt           # System prompt Debugger
│   ├── tester.txt             # System prompt Tester
│   └── optimizer.txt          # System prompt Optimizer
├── server/
│   └── server.js              # Express + WebSocket
│                              # /api/command, /api/stream, /api/agent
│                              # /api/models, /api/files, /api/status
├── frontend/
│   ├── index.html             # SPA dark theme
│   ├── css/style.css          # GitHub dark (~450 lignes)
│   └── js/app.js              # Logic : WS, stream, agent, Prism
├── vscode-extension/
│   ├── package.json           # Manifest VS Code
│   └── src/
│       ├── extension.js       # 9 commandes VS Code
│       ├── bridge.js          # Pont vers le CLI
│       └── panel.js           # Webview panel
├── config/
│   └── default.js             # Configuration par défaut
├── .env.example               # Template de configuration
└── package.json               # Dépendances : chalk, commander, express, ws
```

---

## Variables d'environnement

| Variable | Description | Défaut |
|----------|-------------|--------|
| `MISTRAL_API_KEY` | Clé API Mistral (ou `ollama`) | — |
| `CODAPP_MODEL` | Modèle à utiliser | `mistral-small-latest` |
| `CODAPP_BASE_URL` | URL de l'API LLM | `https://api.mistral.ai/v1` |
| `CODAPP_LOG_LEVEL` | Niveau de log | `info` |
| `PORT` | Port du serveur web | `3000` |

---

## Sécurité

Codapp intègre plusieurs couches de protection :

- **Isolation de chemin** — `FsTool` refuse tout accès en dehors du dossier projet
- **Liste noire terminal** — `rm -rf /`, `format`, `dd if=`… sont bloqués
- **Matrice de permissions** — chaque action est classée SAFE, CONFIRM ou BLOCKED
- **Mode dry-run** — `--dry-run` simule toutes les modifications sans les appliquer
- **Confirmation interactive** — les écritures de fichiers montrent un diff avant de modifier

---

## Roadmap — V2

La prochaine version majeure de Codapp sera centrée sur une **intégration native VS Code** complète, permettant d'utiliser l'assistant directement dans l'éditeur sans passer par l'interface web.

### Ce qui est prévu pour la V2

| Fonctionnalité | Description |
|---|---|
| **Extension VS Code native** | Panel Codapp intégré dans la sidebar de VS Code |
| **Commandes contextuelles** | Clic droit sur un fichier → Expliquer / Corriger / Optimiser / Tester |
| **Inline suggestions** | Suggestions de code directement dans l'éditeur, à la façon Copilot |
| **Chat dans VS Code** | Interface de chat embarquée dans un onglet VS Code |
| **Diagnostic automatique** | Détection des erreurs en temps réel et correction proposée via l'agent |
| **Sync avec l'interface web** | Session partagée entre VS Code et l'interface web |
| **Authentification intégrée** | Login/logout directement depuis l'extension |

> **V2 en cours de développement** — les contributions sont les bienvenues.

---

## Licence

MIT — libre d'utilisation, modification et distribution.
