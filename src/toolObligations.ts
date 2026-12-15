/** Enforce explicit tool instructions without interpreting a provider's private reasoning. */
export function explicitToolObligations(request: string, availableNames: string[]): string[] {
  const required = new Set<string>();
  for (const name of availableNames) {
    if (!/^[a-z][a-z0-9_]*$/i.test(name)) continue;
    const pattern = new RegExp('\\b(?:use|using|call|invoke)\\s+(?:the\\s+)?`?' + name + '`?\\b', 'gi');
    for (const match of request.matchAll(pattern)) {
      const before = request.slice(Math.max(0, match.index! - 70), match.index);
      const after = request.slice(match.index! + match[0].length, match.index! + match[0].length + 40);
      // Optional, negative, quoted educational and alternative instructions are not obligations.
      if (/(?:do not|don't|never|must not|without|how to|whether to)\s*$/i.test(before) ||
          /(?:if needed|if necessary|optionally|may|can)\s*[,;:]?\s*$/i.test(before) ||
          /^\s+(?:or|if needed|if necessary)\b/i.test(after)) continue;
      required.add(name);
    }
  }
  return [...required];
}

export function missingToolObligation(request: string, availableNames: string[], attempted: ReadonlySet<string>): string | null {
  const missing = explicitToolObligations(request, availableNames).filter(name => !attempted.has(name));
  return missing.length ? `The current request explicitly requires ${missing.join(', ')}. Use the required tool before finishing; a plausible answer is not a tool result. Respect all action permissions and report an actual tool failure honestly.` : null;
}
