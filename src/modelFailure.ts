/** Known provider failures are operational state, never a model's guess. */
export function isCreditExhausted(error:unknown):boolean{
  if(!error||typeof error!=='object')return false;
  const e=error as {code?:unknown;error?:{code?:unknown};message?:unknown};
  return e.code==='insufficient_quota'||e.error?.code==='insufficient_quota'||/no credits remaining|insufficient[_ ]quota|exceeded your current quota|credit balance is too low/i.test(String(e.message||''));
}
export function creditExhaustedSummary(model:string):string{
  return `The provider has no API credits available for ${model}. This run could not continue. Add credits in the provider’s billing settings, or choose another configured provider in Choose model, then retry. Your conversation and existing artifacts are preserved.`;
}
