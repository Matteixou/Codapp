import { program } from 'commander';
import chalk from 'chalk';
import { Orchestrator } from '../core/orchestrator.js';
import { resolve } from 'path';
import { createInterface } from 'readline';

const VERSION = '1.0.0';

function createCLI() {
  program
    .name('codapp')
    .description(chalk.bold('🚀 Codapp — Developpeur IA autonome'))
    .version(VERSION);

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

async function runCommand(command, args, options = {}) {
  const spinner = createSpinner();
  spinner.start(`Agent en cours...`);

  try {
    const orchestrator = new Orchestrator(process.cwd());
    await orchestrator.init();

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
  console.log(chalk.bold.cyan('\n🚀 Codapp — Mode interactif'));
  console.log(chalk.gray('Tapez votre demande ou "exit" pour quitter.\n'));

  const orchestrator = new Orchestrator(process.cwd());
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

      const spinner = createSpinner();
      spinner.start('Reflexion...');

      try {
        // Parse la commande si elle correspond a une commande connue
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0];
        const cmdArgs = parts.slice(1);

        const knownCmds = ['explain', 'scan', 'create', 'refactor', 'fix', 'diagnose', 'read'];

        let result;
        if (knownCmds.includes(cmd)) {
          result = await orchestrator.handleCommand(cmd, cmdArgs.map((a) => resolve(a)));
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
