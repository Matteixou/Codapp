const { exec } = require('child_process');
const path = require('path');

// Pont entre l'extension VS Code et le CLI Codapp
class CodappBridge {
  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot;
    this.codappPath = path.join(__dirname, '..', '..', 'bin', 'codapp.js');
  }

  // Execute une commande Codapp et retourne le resultat JSON
  async run(command, args = [], options = {}) {
    const cmdArgs = [command, ...args].join(' ');
    const env = { ...process.env };

    // Injecter les options VS Code
    const vscode = require('vscode');
    const config = vscode.workspace.getConfiguration('codapp');
    const apiKey = config.get('apiKey');
    if (apiKey) {
      env.MISTRAL_API_KEY = apiKey;
    }

    return new Promise((resolve, reject) => {
      const cmd = `node "${this.codappPath}" ${cmdArgs} --yes`;

      exec(cmd, {
        cwd: this.workspaceRoot,
        env,
        maxBuffer: 1024 * 1024,
        timeout: 60000,
      }, (error, stdout, stderr) => {
        if (error && !stdout) {
          reject(new Error(stderr || error.message));
          return;
        }

        resolve({
          success: !error,
          output: stdout || '',
          error: stderr || '',
          command: cmdArgs,
        });
      });
    });
  }
}

module.exports = { CodappBridge };
