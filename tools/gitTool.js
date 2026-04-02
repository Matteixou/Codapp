import { TerminalTool } from './terminalTool.js';

export class GitTool {
  constructor(projectRoot) {
    this.terminal = new TerminalTool(projectRoot);
    this.projectRoot = projectRoot;
  }

  async status() {
    return this.terminal.runCommand('git status --short');
  }

  async diff(file = '') {
    const cmd = file ? `git diff "${file}"` : 'git diff';
    return this.terminal.runCommand(cmd);
  }

  async log(count = 10) {
    return this.terminal.runCommand(`git log --oneline -${count}`);
  }

  async add(files = '.') {
    return this.terminal.runCommand(`git add ${files}`);
  }

  async commit(message) {
    const escaped = message.replace(/"/g, '\\"');
    return this.terminal.runCommand(`git commit -m "${escaped}"`);
  }

  async branch(name) {
    if (name) {
      return this.terminal.runCommand(`git checkout -b "${name}"`);
    }
    return this.terminal.runCommand('git branch');
  }

  async currentBranch() {
    return this.terminal.runCommand('git rev-parse --abbrev-ref HEAD');
  }
}
