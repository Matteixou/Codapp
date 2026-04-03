const vscode = require('vscode');
const { CodappBridge } = require('./bridge');
const { CodappPanel } = require('./panel');

let bridge;

function activate(context) {
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!workspaceRoot) {
    vscode.window.showWarningMessage('Codapp: ouvrez un dossier pour utiliser l\'extension.');
    return;
  }

  bridge = new CodappBridge(workspaceRoot);

  // Commande : Expliquer le fichier courant
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.explain', async () => {
      const file = getActiveFilePath();
      if (!file) return;

      await runWithProgress('Analyse en cours...', async () => {
        const result = await bridge.run('explain', [file]);
        CodappPanel.show(context.extensionUri, 'Analyse', result);
      });
    })
  );

  // Commande : Corriger le fichier courant
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.fix', async () => {
      const file = getActiveFilePath();
      if (!file) return;

      await runWithProgress('Correction en cours...', async () => {
        const result = await bridge.run('fix', [file]);
        CodappPanel.show(context.extensionUri, 'Correction', result);
      });
    })
  );

  // Commande : Diagnostiquer
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.diagnose', async () => {
      const file = getActiveFilePath();
      if (!file) return;

      await runWithProgress('Diagnostic en cours...', async () => {
        const result = await bridge.run('diagnose', [file]);
        CodappPanel.show(context.extensionUri, 'Diagnostic', result);
      });
    })
  );

  // Commande : Refactoriser
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.refactor', async () => {
      const file = getActiveFilePath();
      if (!file) return;

      const instructions = await vscode.window.showInputBox({
        prompt: 'Instructions de refactorisation',
        placeHolder: 'Ex: optimiser les performances, simplifier...',
      });
      if (!instructions) return;

      await runWithProgress('Refactorisation en cours...', async () => {
        const result = await bridge.run('refactor', [file], { description: instructions });
        CodappPanel.show(context.extensionUri, 'Refactorisation', result);
      });
    })
  );

  // Commande : Generer du code
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.create', async () => {
      const description = await vscode.window.showInputBox({
        prompt: 'Que voulez-vous generer ?',
        placeHolder: 'Ex: un systeme d\'authentification JWT...',
      });
      if (!description) return;

      await runWithProgress('Generation en cours...', async () => {
        const result = await bridge.run('create', [], { description });
        CodappPanel.show(context.extensionUri, 'Generation', result);
      });
    })
  );

  // Commande : Scanner le projet
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.scan', async () => {
      await runWithProgress('Scan du projet...', async () => {
        const result = await bridge.run('scan', [workspaceRoot]);
        CodappPanel.show(context.extensionUri, 'Scan', result);
      });
    })
  );

  // Commande : Indexer le projet
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.index', async () => {
      await runWithProgress('Indexation du projet...', async () => {
        const result = await bridge.run('index', []);
        CodappPanel.show(context.extensionUri, 'Index', result);
      });
    })
  );

  // Commande : Rechercher
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.search', async () => {
      const query = await vscode.window.showInputBox({
        prompt: 'Rechercher dans le projet',
        placeHolder: 'Ex: handleCommand, async function...',
      });
      if (!query) return;

      await runWithProgress('Recherche en cours...', async () => {
        const result = await bridge.run('search', [query]);
        CodappPanel.show(context.extensionUri, 'Recherche', result);
      });
    })
  );

  // Commande : Poser une question
  context.subscriptions.push(
    vscode.commands.registerCommand('codapp.ask', async () => {
      const question = await vscode.window.showInputBox({
        prompt: 'Posez votre question a Codapp',
        placeHolder: 'Ex: comment fonctionne le systeme d\'auth ?',
      });
      if (!question) return;

      await runWithProgress('Reflexion...', async () => {
        const result = await bridge.run('ask', [question]);
        CodappPanel.show(context.extensionUri, 'Reponse', result);
      });
    })
  );

  vscode.window.showInformationMessage('Codapp active !');
}

function getActiveFilePath() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Codapp: ouvrez un fichier d\'abord.');
    return null;
  }
  return editor.document.uri.fsPath;
}

async function runWithProgress(title, task) {
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: false },
      task
    );
  } catch (err) {
    vscode.window.showErrorMessage(`Codapp: ${err.message}`);
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
