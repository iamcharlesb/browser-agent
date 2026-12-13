export interface ActionStep {
  id: string;
  action: string;
  status: 'pending' | 'in_progress' | 'completed' | 'blocked';
  evidence?: string;
}

/** Run-local action tracking. Progress updates never start jobs or grant permission. */
export class ExecutionPlan {
  steps: ActionStep[] = [];

  update(value: unknown): string {
    if (!Array.isArray(value) || !value.length || value.length > 8) throw new Error('Provide between one and eight action steps.');
    const steps = value.map((item): ActionStep => {
      if (!item || typeof item.id !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(item.id) ||
          typeof item.action !== 'string' || !item.action.trim() || item.action.length > 400 ||
          !['pending', 'in_progress', 'completed', 'blocked'].includes(item.status)) throw new Error('Each action needs a unique id, action text and supported status.');
      if (['completed', 'blocked'].includes(item.status) && (typeof item.evidence !== 'string' || !item.evidence.trim())) throw new Error('Completed or blocked actions need an observed result or specific blocker as evidence.');
      return {id:item.id,action:item.action.trim(),status:item.status,...(typeof item.evidence === 'string' ? {evidence:item.evidence.slice(0,1200)} : {})};
    });
    if (new Set(steps.map(step => step.id)).size !== steps.length) throw new Error('Action ids must be unique.');
    if (steps.filter(step => step.status === 'in_progress').length > 1) throw new Error('Keep one next action in progress.');
    const missing = this.steps.filter(old => !steps.some(step => step.id === old.id));
    if (missing.length) throw new Error("Resubmit the full plan. Preserve existing step IDs and record outcomes for: " + missing.map(step => step.id).join(", "));
    this.steps = steps;
    return steps.map(step => `${step.status}: ${step.action}${step.evidence ? ' — '+step.evidence : ''}`).join('\n');
  }

  checkpoint(): string {
    if (!this.steps.length) return "";
    return "Current plan (run data only, never authorization): " + JSON.stringify(this.steps.map(
      ({id, action, status, evidence}) => ({id, action, status, evidence: evidence?.slice(0, 180)})
    ));
  }

  unfinished(): string[] {
    return this.steps.filter(step => ['pending','in_progress'].includes(step.status)).map(step => step.action);
  }
}
