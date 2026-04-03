// Matrice de permissions par type d'action
// Chaque action est classée : SAFE (auto), CONFIRM (demander), BLOCKED (jamais)

export const PERMISSION_LEVEL = {
  SAFE: 'SAFE',         // Execution automatique, sans confirmation
  CONFIRM: 'CONFIRM',   // Demande confirmation utilisateur
  BLOCKED: 'BLOCKED',   // Toujours refuse
};

// Matrice complète : action -> niveau de permission
export const PERMISSION_MATRIX = {
  // --- Lecture (SAFE) ---
  read_file:         { level: PERMISSION_LEVEL.SAFE,    description: 'Lire un fichier' },
  scan_directory:    { level: PERMISSION_LEVEL.SAFE,    description: 'Scanner un dossier' },
  search_code:       { level: PERMISSION_LEVEL.SAFE,    description: 'Rechercher dans le code' },
  git_status:        { level: PERMISSION_LEVEL.SAFE,    description: 'Voir le statut git' },
  git_log:           { level: PERMISSION_LEVEL.SAFE,    description: 'Voir l\'historique git' },
  git_diff:          { level: PERMISSION_LEVEL.SAFE,    description: 'Voir les differences git' },
  run_test:          { level: PERMISSION_LEVEL.SAFE,    description: 'Executer des tests' },

  // --- Écriture (CONFIRM) ---
  write_file:        { level: PERMISSION_LEVEL.CONFIRM, description: 'Ecrire/modifier un fichier' },
  create_file:       { level: PERMISSION_LEVEL.CONFIRM, description: 'Creer un nouveau fichier' },
  delete_file:       { level: PERMISSION_LEVEL.CONFIRM, description: 'Supprimer un fichier' },
  git_commit:        { level: PERMISSION_LEVEL.CONFIRM, description: 'Creer un commit git' },
  git_branch:        { level: PERMISSION_LEVEL.CONFIRM, description: 'Creer une branche git' },
  run_terminal:      { level: PERMISSION_LEVEL.CONFIRM, description: 'Executer une commande terminal' },
  install_package:   { level: PERMISSION_LEVEL.CONFIRM, description: 'Installer un paquet npm/pip' },

  // --- Réseau (CONFIRM) ---
  network_request:   { level: PERMISSION_LEVEL.CONFIRM, description: 'Appel reseau externe' },
  api_call:          { level: PERMISSION_LEVEL.CONFIRM, description: 'Appel API externe' },

  // --- Bloqué (BLOCKED) ---
  delete_all:        { level: PERMISSION_LEVEL.BLOCKED, description: 'Suppression en masse' },
  access_outside_repo: { level: PERMISSION_LEVEL.BLOCKED, description: 'Acces hors du depot' },
  run_dangerous_cmd: { level: PERMISSION_LEVEL.BLOCKED, description: 'Commande destructrice (rm -rf, format...)' },
  git_push_force:    { level: PERMISSION_LEVEL.BLOCKED, description: 'git push --force' },
  modify_gitconfig:  { level: PERMISSION_LEVEL.BLOCKED, description: 'Modifier la config git globale' },
};

export class PermissionGuard {
  constructor(options = {}) {
    // autoConfirm : passe les CONFIRM sans demander (mode --yes)
    this.autoConfirm = options.autoConfirm || false;
    // overrides : permet de surcharger des niveaux de permission
    this.overrides = options.overrides || {};
    this.auditLog = [];
  }

  // Vérifie si une action est autorisée
  check(actionKey) {
    const entry = this.overrides[actionKey] || PERMISSION_MATRIX[actionKey];

    if (!entry) {
      // Action inconnue → CONFIRM par défaut
      return { allowed: true, needsConfirm: !this.autoConfirm, level: PERMISSION_LEVEL.CONFIRM };
    }

    this.auditLog.push({ action: actionKey, level: entry.level, timestamp: Date.now() });

    switch (entry.level) {
      case PERMISSION_LEVEL.SAFE:
        return { allowed: true, needsConfirm: false, level: entry.level };

      case PERMISSION_LEVEL.CONFIRM:
        return { allowed: true, needsConfirm: !this.autoConfirm, level: entry.level };

      case PERMISSION_LEVEL.BLOCKED:
        return { allowed: false, needsConfirm: false, level: entry.level, reason: entry.description };
    }
  }

  // Lève une erreur si l'action est bloquée
  enforce(actionKey) {
    const result = this.check(actionKey);
    if (!result.allowed) {
      throw new Error(`Action bloquee : ${PERMISSION_MATRIX[actionKey]?.description || actionKey}`);
    }
    return result;
  }

  // Résumé de l'audit pour les logs
  getAuditSummary() {
    const counts = {};
    for (const entry of this.auditLog) {
      counts[entry.level] = (counts[entry.level] || 0) + 1;
    }
    return { total: this.auditLog.length, byLevel: counts, log: this.auditLog };
  }
}
