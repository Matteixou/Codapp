import { askConfirmation, showDiffAndConfirm } from './confirm.js';

// Workflow plan-then-execute : analyse -> plan -> diff -> validation -> application
export class Planner {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.llm = orchestrator.llm;
    this.tools = orchestrator.tools;
    this.logger = orchestrator.logger;
  }

  // Genere un plan d'action a partir d'une requete complexe
  async createPlan(request, projectSummary = '') {
    const prompt = `Tu es l'orchestrateur de Codapp. L'utilisateur veut:
"${request}"

${projectSummary ? `Contexte du projet:\n${projectSummary}\n` : ''}

Cree un plan d'action detaille en JSON:
{
  "objective": "description courte de l'objectif",
  "steps": [
    {
      "id": 1,
      "action": "explain|create|refactor|fix|run",
      "target": "fichier ou description",
      "description": "ce que cette etape fait",
      "dependsOn": []
    }
  ],
  "filesToModify": ["liste des fichiers qui seront modifies"],
  "filesToCreate": ["liste des nouveaux fichiers"],
  "risks": ["risques potentiels"]
}`;

    const response = await this.llm.ask(prompt);
    const jsonMatch = response.content.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      throw new Error('Impossible de generer un plan');
    }

    const plan = JSON.parse(jsonMatch[0]);
    plan.status = 'draft';
    plan.createdAt = new Date().toISOString();

    await this.logger.info('Planner', 'Plan cree', {
      objective: plan.objective,
      steps: plan.steps.length,
    });

    return plan;
  }

  // Affiche le plan et demande validation
  async presentPlan(plan) {
    console.log('\n📋 Plan d\'action:');
    console.log(`\x1b[1m${plan.objective}\x1b[0m\n`);

    for (const step of plan.steps) {
      const deps = step.dependsOn?.length ? ` (apres etape ${step.dependsOn.join(', ')})` : '';
      console.log(`  ${step.id}. [${step.action}] ${step.description}${deps}`);
      if (step.target) console.log(`     -> ${step.target}`);
    }

    if (plan.filesToModify?.length) {
      console.log(`\n📝 Fichiers modifies: ${plan.filesToModify.join(', ')}`);
    }
    if (plan.filesToCreate?.length) {
      console.log(`📄 Fichiers crees: ${plan.filesToCreate.join(', ')}`);
    }
    if (plan.risks?.length) {
      console.log(`\n⚠️  Risques:`);
      plan.risks.forEach((r) => console.log(`  - ${r}`));
    }

    const confirmed = await askConfirmation('Executer ce plan ?');
    return confirmed;
  }

  // Execute le plan etape par etape
  async executePlan(plan) {
    plan.status = 'executing';
    const results = [];

    for (const step of plan.steps) {
      // Verifier les dependances
      if (step.dependsOn?.length) {
        const failed = step.dependsOn.some((depId) => {
          const depResult = results.find((r) => r.stepId === depId);
          return !depResult || depResult.status !== 'SUCCESS';
        });
        if (failed) {
          results.push({
            stepId: step.id,
            status: 'SKIPPED',
            reason: 'Dependance echouee',
          });
          continue;
        }
      }

      console.log(`\n⏳ Etape ${step.id}/${plan.steps.length}: ${step.description}`);

      try {
        const result = await this.orchestrator.handleCommand(
          step.action,
          step.target ? [step.target] : [],
          { description: step.description }
        );

        results.push({
          stepId: step.id,
          status: result.status,
          data: result.data,
        });

        if (result.status === 'SUCCESS') {
          console.log(`  ✅ Etape ${step.id} terminee`);
        } else {
          console.log(`  ❌ Etape ${step.id} echouee: ${result.error}`);

          const continueExec = await askConfirmation('Continuer malgre l\'erreur ?');
          if (!continueExec) {
            plan.status = 'aborted';
            break;
          }
        }
      } catch (err) {
        results.push({
          stepId: step.id,
          status: 'FAILED',
          error: err.message,
        });
        console.log(`  ❌ Erreur: ${err.message}`);

        const continueExec = await askConfirmation('Continuer malgre l\'erreur ?');
        if (!continueExec) {
          plan.status = 'aborted';
          break;
        }
      }
    }

    if (plan.status !== 'aborted') {
      plan.status = 'completed';
    }

    const succeeded = results.filter((r) => r.status === 'SUCCESS').length;
    const failed = results.filter((r) => r.status === 'FAILED').length;

    await this.logger.info('Planner', 'Plan termine', {
      status: plan.status,
      succeeded,
      failed,
      total: plan.steps.length,
    });

    return {
      plan,
      results,
      summary: {
        total: plan.steps.length,
        succeeded,
        failed,
        skipped: results.filter((r) => r.status === 'SKIPPED').length,
      },
    };
  }

  // Workflow complet : plan -> validation -> execution
  async planAndExecute(request, projectSummary = '') {
    const plan = await this.createPlan(request, projectSummary);
    const confirmed = await this.presentPlan(plan);

    if (!confirmed) {
      return {
        agent: 'Planner',
        status: 'FAILED',
        error: 'Plan refuse par l\'utilisateur',
        data: { plan },
      };
    }

    const execution = await this.executePlan(plan);

    return {
      agent: 'Planner',
      status: execution.plan.status === 'completed' ? 'SUCCESS' : 'FAILED',
      data: {
        type: 'plan-execution',
        ...execution,
      },
    };
  }
}
