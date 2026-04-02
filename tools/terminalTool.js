import { exec } from 'child_process';
import { resolve } from 'path';

const BLACKLISTED_PATTERNS = [
  /rm\s+-rf\s+\//,
  /format\s+[a-zA-Z]:/,
  /mkfs/,
  /dd\s+if=/,
  /:\(\)\{.*\|.*&\}.*;/,
  /del\s+\/s\s+\/q\s+[a-zA-Z]:\\/,
  /shutdown/,
  /reboot/,
];

export class TerminalTool {
  constructor(projectRoot) {
    this.projectRoot = resolve(projectRoot);
  }

  // Securite : bloque les commandes dangereuses
  _validateCommand(command) {
    for (const pattern of BLACKLISTED_PATTERNS) {
      if (pattern.test(command)) {
        throw new Error(`Commande bloquee (dangereuse) : "${command}"`);
      }
    }
    return true;
  }

  async runCommand(command, options = {}) {
    this._validateCommand(command);

    const { timeout = 30000, cwd = this.projectRoot } = options;

    return new Promise((resolve) => {
      exec(command, { cwd, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          resolve({
            success: false,
            command,
            stdout: stdout || '',
            stderr: stderr || error.message,
            exitCode: error.code || 1,
          });
        } else {
          resolve({
            success: true,
            command,
            stdout: stdout || '',
            stderr: stderr || '',
            exitCode: 0,
          });
        }
      });
    });
  }
}
