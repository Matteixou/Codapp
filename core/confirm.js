import { createInterface } from 'readline';

// Demande confirmation a l'utilisateur avant une action sensible
export function askConfirmation(message) {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    rl.question(`\n⚠️  ${message} (o/n) > `, (answer) => {
      rl.close();
      const normalized = answer.trim().toLowerCase();
      resolve(normalized === 'o' || normalized === 'oui' || normalized === 'y' || normalized === 'yes');
    });
  });
}

// Affiche un diff avant/apres et demande confirmation
export function showDiffAndConfirm(filePath, oldContent, newContent) {
  const oldLines = oldContent.split('\n');
  const newLines = newContent.split('\n');

  console.log(`\n📄 Fichier: ${filePath}`);
  console.log('─'.repeat(60));

  // Diff simplifie ligne par ligne
  const maxLen = Math.max(oldLines.length, newLines.length);
  let changes = 0;

  for (let i = 0; i < maxLen; i++) {
    const oldLine = oldLines[i];
    const newLine = newLines[i];

    if (oldLine === undefined) {
      console.log(`\x1b[32m+ ${i + 1}: ${newLine}\x1b[0m`);
      changes++;
    } else if (newLine === undefined) {
      console.log(`\x1b[31m- ${i + 1}: ${oldLine}\x1b[0m`);
      changes++;
    } else if (oldLine !== newLine) {
      console.log(`\x1b[31m- ${i + 1}: ${oldLine}\x1b[0m`);
      console.log(`\x1b[32m+ ${i + 1}: ${newLine}\x1b[0m`);
      changes++;
    }
  }

  console.log('─'.repeat(60));
  console.log(`${changes} ligne(s) modifiee(s)`);

  return askConfirmation('Appliquer ces modifications ?');
}
