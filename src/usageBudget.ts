/** Estimates cover all locally tracked usage, not a provider balance or billing period. */
export function usageBudget(rows: Array<{totalTokens:number; estimatedCostUsd:number|null}>, raw=process.env.BROWSER_AGENT_TRACKED_BUDGET_USD) {
  const limitUsd = raw?.trim() ? Number(raw) : null;
  if (limitUsd !== null && (!Number.isFinite(limitUsd) || limitUsd <= 0)) throw new Error("BROWSER_AGENT_TRACKED_BUDGET_USD must be a positive dollar amount.");
  const unpricedTokens = rows.reduce((n,row)=>n+(row.estimatedCostUsd===null?row.totalTokens:0),0);
  const estimatedSpendUsd = rows.reduce((n,row)=>n+(row.estimatedCostUsd??0),0);
  const estimateComplete = unpricedTokens===0;
  return {limitUsd,estimatedSpendUsd,unpricedTokens,estimateComplete,
    remainingUsd:limitUsd!==null&&estimateComplete?Math.max(0,limitUsd-estimatedSpendUsd):null,
    usedPercent:limitUsd!==null&&estimateComplete?Math.min(100,100*estimatedSpendUsd/limitUsd):null,
    scope:"all_tracked_usage",enforced:false};
}
