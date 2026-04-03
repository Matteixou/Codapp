import { program } from 'commander';
import chalk from 'chalk';
import { Orchestrator } from '../core/orchestrator.js';
import { resolve } from 'path';
import { createInterface } from 'readline';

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

  // Phase 4 : codapp watch
  program
    .command('watch')
    .description('Mode autonome — surveille les fichiers et detecte les problemes')
    .option('--auto-fix', 'Appliquer les corrections automatiquement')
    .action(async (options) => {
      await runCommand('watch', [], { autoFix: options.autoFix || false });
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

async function runCommand(command, args, options = {}) {
  const spinner = createSpinner();
  spinner.start('Agent en cours...');

  try {
    const globalOpts = getGlobalOptions();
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
  ask <question>               Question libre
  run <commande>               Executer une commande terminal
  index                        Indexer le projet complet
  search <terme>               Rechercher dans le code
  plan <description>           Plan multi-etapes avec validation
  watch                        Mode autonome (surveillance)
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
