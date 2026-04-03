import { program } from 'commander';
import chalk from 'chalk';
import { Orchestrator } from '../core/orchestrator.js';
import { resolve } from 'path';
import { createInterface } from 'readline';
import {
  loadGlobalConfig,
  saveGlobalConfig,
  resolveApiKey,
  resolveModel,
  GLOBAL_CONFIG_FILE,
} from '../core/configManager.js';

const VERSION = '4.0.0';

function createCLI() {
  program
    .name('codapp')
    .description(chalk.bold('🚀 Codapp — Developpeur IA autonome'))
    .version(VERSION)
    .option('--dry-run', 'Simuler les modifications sans les appliquer')
    .option('--yes', 'Accepter automatiquement toutes les confirmations');

  // codapp explain <file>
  program
    .command('explain <file>')
    .description('Analyser et expliquer un fichier')
    .action(async (file) => {
      await runCommand('explain', [resolve(file)]);
    });

  // codapp scan [dir]
  program
    .command('scan [dir]')
    .description('Scanner la structure du projet')
    .action(async (dir) => {
      await runCommand('scan', [resolve(dir || '.')]);
    });

  // codapp create <description...>
  program
    .command('create <description...>')
    .description('Generer du code a partir d\'une description')
    .action(async (description) => {
      await runCommand('create', [], { description: description.join(' ') });
    });

  // codapp refactor <file> <instructions...>
  program
    .command('refactor <file> <instructions...>')
    .description('Refactoriser un fichier')
    .action(async (file, instructions) => {
      await runCommand('refactor', [resolve(file)], { description: instructions.join(' ') });
    });

  // codapp fix [file]
  program
    .command('fix [file]')
    .description('Analyser et corriger une erreur')
    .option('-l, --log <errorLog>', 'Log d\'erreur a analyser')
    .action(async (file, options) => {
      await runCommand('fix', [file ? resolve(file) : ''], { errorLog: options.log || '' });
    });

  // codapp diagnose <file>
  program
    .command('diagnose <file>')
    .description('Diagnostiquer les problemes dans un fichier')
    .action(async (file) => {
      await runCommand('diagnose', [resolve(file)]);
    });

  // Phase 2 : codapp ask <question...>
  program
    .command('ask <question...>')
    .description('Poser une question en langage naturel')
    .action(async (question) => {
      await runCommand('ask', question);
    });

  // Phase 2 : codapp run <command...>
  program
    .command('run <command...>')
    .description('Executer une commande terminal (avec confirmation)')
    .action(async (command) => {
      await runCommand('run', command);
    });

  // Phase 3 : codapp index
  program
    .command('index')
    .description('Indexer le projet complet (structure, dependances, modules)')
    .action(async () => {
      await runCommand('index', []);
    });

  // Phase 3 : codapp search <query...>
  program
    .command('search <query...>')
    .description('Rechercher dans tout le projet')
    .action(async (query) => {
      await runCommand('search', query);
    });

  // Phase 3 : codapp plan <description...>
  program
    .command('plan <description...>')
    .description('Creer et executer un plan d\'action multi-etapes')
    .action(async (description) => {
      await runCommand('plan', description);
    });

  // V2 : codapp test <file>
  program
    .command('test <file>')
    .description('Generer des tests unitaires pour un fichier')
    .option('-i, --instructions <text>', 'Instructions specifiques')
    .action(async (file, options) => {
      await runCommand('test', [resolve(file)], { description: options.instructions || '' });
    });

  // V2 : codapp optimize <file>
  program
    .command('optimize <file>')
    .description('Optimiser le code d\'un fichier')
    .option('-f, --focus <area>', 'Focus : performance, lisibilite, securite')
    .action(async (file, options) => {
      await runCommand('optimize', [resolve(file)], { description: options.focus || '' });
    });

  // V2 : codapp audit [dir]
  program
    .command('audit [dir]')
    .description('Audit de performance sur le projet entier')
    .action(async (dir) => {
      await runCommand('audit', [resolve(dir || '.')]);
    });

  // Phase 4 : codapp watch
  program
    .command('watch')
    .description('Mode autonome — surveille les fichiers et detecte les problemes')
    .option('--auto-fix', 'Appliquer les corrections automatiquement')
    .action(async (options) => {
      await runCommand('watch', [], { autoFix: options.autoFix || false });
    });

  // codapp config
  program
    .command('config')
    .description('Configurer Codapp (cle API, modele...)')
    .option('--key <apiKey>', 'Definir la cle API Mistral')
    .option('--model <model>', 'Definir le modele LLM')
    .option('--show', 'Afficher la configuration actuelle')
    .option('--reset', 'Reinitialiser la configuration')
    .action(async (options) => {
      await handleConfig(options);
    });

  // codapp chat
  program
    .command('chat')
    .description('Mode conversation interactive')
    .action(async () => {
      await interactiveMode();
    });

  // Commande par defaut : mode interactif
  program.action(async () => {
    await interactiveMode();
  });

  return program;
}

function getGlobalOptions() {
  const opts = program.opts();
  return {
    dryRun: opts.dryRun || false,
    autoConfirm: opts.yes || false,
  };
}

async function handleConfig(options) {
  if (options.reset) {
    await saveGlobalConfig({});
    console.log(chalk.green('✔ Configuration reinitalisee'));
    return;
  }

  const config = await loadGlobalConfig();

  if (options.key) {
    config.apiKey = options.key;
    await saveGlobalConfig(config);
    console.log(chalk.green('✔ Cle API sauvegardee dans ' + GLOBAL_CONFIG_FILE));
  }
  if (options.model) {
    config.model = options.model;
    await saveGlobalConfig(config);
    console.log(chalk.green(`✔ Modele defini : ${options.model}`));
  }

  if (options.show || (!options.key && !options.model && !options.reset)) {
    const apiKey = config.apiKey || process.env.MISTRAL_API_KEY;
    const model = config.model || process.env.CODAPP_MODEL || 'mistral-small-latest';
    console.log(chalk.bold('\n⚙️  Configuration Codapp'));
    console.log(`  Cle API  : ${apiKey ? chalk.green('***' + apiKey.slice(-4)) : chalk.red('Non definie')}`);
    console.log(`  Modele   : ${chalk.cyan(model)}`);
    console.log(`  Config   : ${chalk.gray(GLOBAL_CONFIG_FILE)}`);
    console.log(chalk.gray('\n  Autres options : --key, --model, --reset'));
  }
}

async function runCommand(command, args, options = {}) {
  const spinner = createSpinner();
  spinner.start('Agent en cours...');

  try {
    const globalOpts = getGlobalOptions();
    // Résoudre la clé API avant d'init l'orchestrateur
    await resolveApiKey(process.cwd());
    const orchestrator = new Orchestrator(process.cwd(), globalOpts);
    await orchestrator.init();

    if (globalOpts.dryRun) {
      console.log(chalk.yellow('\n🔍 Mode DRY RUN — aucune modification ne sera appliquee'));
    }

    const result = await orchestrator.handleCommand(command, args, options);
    spinner.stop();

    displayResult(result);
  } catch (err) {
    spinner.stop();
    console.error(chalk.red(`\n❌ Erreur: ${err.message}`));
    process.exit(1);
  }
}

async function interactiveMode() {
  const globalOpts = getGlobalOptions();

  console.log(chalk.bold.cyan('\n🚀 Codapp — Mode interactif'));
  console.log(chalk.gray('Commandes: explain, scan, create, refactor, fix, diagnose, ask, run, index, search, plan, watch'));
  console.log(chalk.gray('Tapez votre demande ou "exit" pour quitter.\n'));

  if (globalOpts.dryRun) {
    console.log(chalk.yellow('🔍 Mode DRY RUN actif\n'));
  }

  const orchestrator = new Orchestrator(process.cwd(), globalOpts);
  await orchestrator.init();

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const prompt = () => {
    rl.question(chalk.green('codapp > '), async (input) => {
      const trimmed = input.trim();
      if (!trimmed) return prompt();
      if (trimmed === 'exit' || trimmed === 'quit') {
        console.log(chalk.gray('\nA bientot! 👋'));
        rl.close();
        return;
      }
      if (trimmed === 'help') {
        showHelp();
        return prompt();
      }

      const spinner = createSpinner();
      spinner.start('Reflexion...');

      try {
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0];
        const cmdArgs = parts.slice(1);

        const knownCmds = ['explain', 'scan', 'create', 'refactor', 'fix', 'diagnose', 'read', 'ask', 'run', 'index', 'search', 'plan', 'watch'];

        let result;
        if (knownCmds.includes(cmd)) {
          const resolvedArgs = ['run', 'ask', 'create', 'search', 'plan'].includes(cmd)
            ? cmdArgs
            : cmd === 'index' ? [] : cmdArgs.map((a) => resolve(a));
          result = await orchestrator.handleCommand(cmd, resolvedArgs);
        } else {
          result = await orchestrator.handleFreeInput(trimmed);
        }

        spinner.stop();
        displayResult(result);
      } catch (err) {
        spinner.stop();
        console.error(chalk.red(`❌ ${err.message}`));
      }

      prompt();
    });
  };

  prompt();
}

function showHelp() {
  console.log(chalk.cyan(`
Commandes disponibles:
  explain <fichier>            Analyser un fichier
  scan [dossier]               Scanner un projet
  create <description>         Generer du code
  refactor <fichier> <desc>    Refactoriser
  fix [fichier] [-l log]       Corriger une erreur
  diagnose <fichier>           Diagnostiquer
  test <fichier>               Generer des tests unitaires
  optimize <fichier>           Optimiser le code
  audit [dossier]              Audit de performance projet
  ask <question>               Question libre
  run <commande>               Executer une commande terminal
  index                        Indexer le projet complet
  search <terme>               Rechercher dans le code
  plan <description>           Plan multi-etapes avec validation
  watch                        Mode autonome (surveillance)
  config [--key --model]       Configurer Codapp
  help                         Afficher cette aide
  exit                         Quitter
`));
}

function displayResult(result) {
  if (!result) return;

  const statusColor = result.status === 'SUCCESS' ? chalk.green : chalk.red;
  console.log(statusColor(`\n[${result.agent}] ${result.status}`));

  if (result.status === 'FAILED') {
    console.log(chalk.red(`Erreur: ${result.error}`));
    return;
  }

  const data = result.data;
  if (!data) return;

  // Dry run
  if (data.type === 'dry-run') {
    console.log(chalk.yellow(`\n🔍 [DRY RUN] ${data.message}`));
    if (data.command) console.log(chalk.gray(`Commande: ${data.command}`));
    if (data.file) console.log(chalk.gray(`Fichier: ${data.file}`));
    return;
  }

  // Pipeline
  if (data.type === 'pipeline') {
    console.log(chalk.cyan(`\n🔗 Pipeline: ${data.stepsCompleted} etapes completees`));
    data.results.forEach((r, i) => {
      const color = r.status === 'SUCCESS' ? chalk.green : chalk.red;
      console.log(color(`  ${i + 1}. [${r.agent}] ${r.status}`));
    });
    return;
  }

  // Run
  if (data.type === 'run') {
    if (data.stdout) console.log(chalk.white(`\n${data.stdout}`));
    if (data.stderr) console.log(chalk.yellow(data.stderr));
    return;
  }

  // Apply
  if (data.type === 'apply') {
    console.log(chalk.green(`\n✅ Fichier ecrit: ${data.file}`));
    return;
  }

  // Index
  if (data.type === 'index') {
    console.log(chalk.cyan('\n📊 Index du projet:'));
    console.log(chalk.white(data.summary));
    return;
  }

  // Search
  if (data.type === 'search') {
    const cm = data.codeMatches;
    console.log(chalk.cyan(`\n🔍 Recherche: "${data.query}" — ${cm.totalMatches} resultats dans ${cm.filesMatched} fichiers`));
    for (const file of cm.results.slice(0, 10)) {
      console.log(chalk.yellow(`\n  📄 ${file.file} (${file.matchCount} match)`));
      for (const m of file.matches.slice(0, 3)) {
        console.log(chalk.gray(`    L${m.line}: `) + chalk.white(m.content));
      }
    }
    if (data.indexMatches?.length) {
      console.log(chalk.cyan('\n  Fichiers pertinents (index):'));
      for (const f of data.indexMatches) {
        console.log(chalk.gray(`    ${f.path} (score: ${f.score})`));
      }
    }
    return;
  }

  // Plan execution
  if (data.type === 'plan-execution') {
    const s = data.summary;
    console.log(chalk.cyan(`\n📋 Plan termine: ${s.succeeded}/${s.total} etapes reussies`));
    if (s.failed) console.log(chalk.red(`  ${s.failed} echouee(s)`));
    if (s.skipped) console.log(chalk.yellow(`  ${s.skipped} ignoree(s)`));
    return;
  }

  // Tests generés
  if (data.type === 'generate-tests') {
    console.log(chalk.cyan(`\n🧪 Tests generes (${data.framework})`));
    console.log(chalk.gray(`  Source : ${data.sourceFile}`));
    console.log(chalk.gray(`  Fichier suggere : ${data.testFile}`));
    console.log(chalk.white(`\n${data.testCode}`));
    return;
  }

  // Tests exécutés
  if (data.type === 'run-tests') {
    const icon = data.success ? '✅' : '❌';
    console.log(chalk.bold(`\n${icon} Tests (exit code: ${data.exitCode})`));
    if (data.output) console.log(chalk.white(data.output));
    if (data.errors) console.log(chalk.yellow(data.errors));
    return;
  }

  // Optimisation
  if (data.type === 'optimize') {
    const diff = data.linesDiff;
    const diffStr = diff < 0 ? chalk.green(`${diff} lignes`) : diff > 0 ? chalk.yellow(`+${diff} lignes`) : 'meme taille';
    console.log(chalk.cyan(`\n⚡ Optimisation : ${data.file} (${diffStr})`));
    console.log(chalk.white(`\n${data.analysis}`));
    return;
  }

  // Audit
  if (data.type === 'audit') {
    console.log(chalk.cyan(`\n🔍 Audit : ${data.filesAudited} fichiers, ${data.issuesFound} problemes`));
    if (data.issues.length > 0) {
      for (const issue of data.issues.slice(0, 10)) {
        const color = issue.severity === 'majeur' ? chalk.red : chalk.yellow;
        console.log(color(`  [${issue.severity}] ${issue.file}:${issue.line} — ${issue.message}`));
      }
    }
    if (data.summary) console.log(chalk.white(`\n${data.summary}`));
    return;
  }

  // Complexité
  if (data.type === 'complexity') {
    const m = data.metrics;
    console.log(chalk.cyan(`\n📊 Complexite : ${data.file}`));
    console.log(chalk.gray(`  Lignes: ${m.lines} | Fonctions: ${m.functions} | Imbrication max: ${m.maxNesting} | Cyclomatique: ~${m.cyclomaticEstimate}`));
    console.log(chalk.white(`\n${data.recommendations}`));
    return;
  }

  // Resultats standards
  if (data.analysis) {
    console.log(chalk.white(`\n${data.analysis}`));
  } else if (data.response) {
    console.log(chalk.white(`\n${data.response}`));
  } else if (data.code) {
    console.log(chalk.cyan('\n--- Code genere ---'));
    console.log(data.code);
    if (data.suggestedFile) {
      console.log(chalk.gray(`\nFichier suggere: ${data.suggestedFile}`));
    }
  } else if (data.content) {
    console.log(chalk.white(`\n${data.content}`));
  }

  if (data.usage) {
    console.log(
      chalk.gray(`\n📊 Tokens: ${data.usage.prompt_tokens} in / ${data.usage.completion_tokens} out`)
    );
  }
}

// Spinner minimaliste
function createSpinner() {
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let i = 0;
  let interval = null;

  return {
    start(text) {
      process.stdout.write('\n');
      interval = setInterval(() => {
        process.stdout.write(`\r${chalk.cyan(frames[i++ % frames.length])} ${chalk.gray(text)}`);
      }, 80);
    },
    stop() {
      if (interval) {
        clearInterval(interval);
        process.stdout.write('\r' + ' '.repeat(60) + '\r');
      }
    },
  };
}

export { createCLI };
