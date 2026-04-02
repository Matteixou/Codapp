import { appendFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

const LEVELS = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

export class Logger {
  constructor(projectRoot, options = {}) {
    this.logDir = join(projectRoot, 'logs');
    this.level = LEVELS[options.level || 'INFO'];
    this.console = options.console ?? false;
    this._ready = this._init();
  }

  async _init() {
    if (!existsSync(this.logDir)) {
      await mkdir(this.logDir, { recursive: true });
    }
  }

  _timestamp() {
    return new Date().toISOString();
  }

  _logFile() {
    const date = new Date().toISOString().split('T')[0];
    return join(this.logDir, `codapp-${date}.log`);
  }

  async _write(level, source, message, data = null) {
    if (LEVELS[level] < this.level) return;

    await this._ready;

    const entry = {
      timestamp: this._timestamp(),
      level,
      source,
      message,
      ...(data ? { data } : {}),
    };

    const line = JSON.stringify(entry) + '\n';

    await appendFile(this._logFile(), line, 'utf-8');

    if (this.console) {
      const prefix = `[${entry.timestamp}] [${level}] [${source}]`;
      console.log(`${prefix} ${message}`);
    }
  }

  debug(source, message, data) {
    return this._write('DEBUG', source, message, data);
  }

  info(source, message, data) {
    return this._write('INFO', source, message, data);
  }

  warn(source, message, data) {
    return this._write('WARN', source, message, data);
  }

  error(source, message, data) {
    return this._write('ERROR', source, message, data);
  }

  // Log une action d'agent complete (tool call trace)
  async logAgentAction(agentName, action, input, output, durationMs) {
    return this._write('INFO', agentName, `Action: ${action}`, {
      input: typeof input === 'string' ? input : JSON.stringify(input).slice(0, 500),
      status: output?.status,
      durationMs,
    });
  }

  // Log un appel LLM (observabilite)
  async logLLMCall(model, promptTokens, completionTokens, durationMs) {
    return this._write('INFO', 'LLM', `Appel ${model}`, {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      durationMs,
    });
  }
}
