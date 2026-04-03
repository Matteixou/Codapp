const vscode = require('vscode');

// Panneau webview pour afficher les resultats de Codapp
class CodappPanel {
  static currentPanel = null;

  static show(extensionUri, title, result) {
    const column = vscode.ViewColumn.Beside;

    if (CodappPanel.currentPanel) {
      CodappPanel.currentPanel.panel.reveal(column);
      CodappPanel.currentPanel._update(title, result);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'codappResult',
      `Codapp: ${title}`,
      column,
      { enableScripts: true }
    );

    CodappPanel.currentPanel = new CodappPanel(panel);
    CodappPanel.currentPanel._update(title, result);
  }

  constructor(panel) {
    this.panel = panel;
    this.panel.onDidDispose(() => {
      CodappPanel.currentPanel = null;
    });
  }

  _update(title, result) {
    this.panel.title = `Codapp: ${title}`;
    this.panel.webview.html = this._getHtml(title, result);
  }

  _getHtml(title, result) {
    const output = this._escapeHtml(result.output || '');
    const error = this._escapeHtml(result.error || '');
    const statusClass = result.success ? 'success' : 'error';
    const statusIcon = result.success ? '✅' : '❌';

    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 16px;
      line-height: 1.6;
    }
    h1 {
      font-size: 1.4em;
      border-bottom: 1px solid var(--vscode-panel-border);
      padding-bottom: 8px;
      margin-bottom: 16px;
    }
    .status {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 4px;
      font-weight: bold;
      margin-bottom: 16px;
    }
    .success { background: #1a3a1a; color: #4ec94e; }
    .error { background: #3a1a1a; color: #c94e4e; }
    .output {
      background: var(--vscode-textCodeBlock-background);
      padding: 16px;
      border-radius: 6px;
      white-space: pre-wrap;
      word-wrap: break-word;
      font-family: var(--vscode-editor-font-family);
      font-size: var(--vscode-editor-font-size);
      overflow-x: auto;
    }
    .error-output {
      color: var(--vscode-errorForeground);
      margin-top: 12px;
    }
    .meta {
      color: var(--vscode-descriptionForeground);
      font-size: 0.85em;
      margin-top: 16px;
    }
  </style>
</head>
<body>
  <h1>🚀 Codapp — ${this._escapeHtml(title)}</h1>
  <div class="status ${statusClass}">${statusIcon} ${result.success ? 'Succes' : 'Erreur'}</div>
  <div class="output">${output}</div>
  ${error ? `<div class="output error-output">${error}</div>` : ''}
  <div class="meta">Commande: codapp ${this._escapeHtml(result.command || '')}</div>
</body>
</html>`;
  }

  _escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

module.exports = { CodappPanel };
