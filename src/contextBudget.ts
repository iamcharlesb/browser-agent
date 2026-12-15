/** Bound text context by removing complete old observation/action/result rounds. */
export interface ContextMessage { role?: string; content?: unknown; [key: string]: unknown }
export class ContextBudgetExceeded extends Error {}

const TOOL_TRUNCATE_MARKER = "\n[tool output truncated to fit context budget]";
const TOOL_MIN_KEEP_CHARS = 1200;
const REFERENCE_PREFIX = "REFERENCE DATA (";
const TASK_MARKER = "\nTASK: ";
const REFERENCE_TRUNCATE_MARKER = "\n[historical reference data trimmed to fit context budget]";

export function contextCharacters(messages: ContextMessage[]): number {
  return JSON.stringify(messages, (_key, value) =>
    typeof value === "string" && value.startsWith("data:image/") ? "[image budgeted separately]" : value
  ).length;
}

function trimReferenceDataInText(text: string, charsToSave: number): string {
  const refStart = text.indexOf(REFERENCE_PREFIX);
  if (refStart < 0) return text;
  const taskStart = text.indexOf(TASK_MARKER, refStart);
  if (taskStart < 0) return text;
  const refBlock = text.slice(refStart, taskStart);
  const minHeader = refBlock.indexOf("\n");
  const headerEnd = minHeader >= 0 ? minHeader + 1 : REFERENCE_PREFIX.length;
  const bodyLen = refBlock.length - headerEnd;
  if (bodyLen <= REFERENCE_TRUNCATE_MARKER.length + 64) return text;
  const targetBodyLen = Math.max(0, bodyLen - charsToSave - REFERENCE_TRUNCATE_MARKER.length);
  const trimmedRef =
    targetBodyLen > 0
      ? refBlock.slice(0, headerEnd + targetBodyLen) + REFERENCE_TRUNCATE_MARKER
      : refBlock.slice(0, headerEnd).trimEnd() + REFERENCE_TRUNCATE_MARKER;
  return text.slice(0, refStart) + trimmedRef + text.slice(taskStart);
}

function trimReferenceDataInMessage(message: ContextMessage, charsToSave: number): ContextMessage {
  if (typeof message.content === "string") {
    const next = trimReferenceDataInText(message.content, charsToSave);
    return next === message.content ? message : { ...message, content: next };
  }
  if (Array.isArray(message.content)) {
    let changed = false;
    const nextParts = message.content.map((part) => {
      if (part && typeof part === "object" && (part as { type?: string; text?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string") {
        const text = (part as { text: string }).text;
        const next = trimReferenceDataInText(text, charsToSave);
        if (next !== text) {
          changed = true;
          return { ...(part as Record<string, unknown>), text: next };
        }
      }
      return part;
    });
    return changed ? { ...message, content: nextParts } : message;
  }
  return message;
}

export function compactContext(messages: ContextMessage[], maxCharacters: number, keepRecentTurns = 2): { removedMessages: number; before: number; after: number } {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || !Number.isSafeInteger(keepRecentTurns) || keepRecentTurns < 1) {
    throw new Error("Context budget and recent-turn count must be positive integers.");
  }
  const before = contextCharacters(messages);
  if (before <= maxCharacters) return { removedMessages: 0, before, after: before };
  const firstUser = messages.findIndex(message => message.role === "user");
  const start = firstUser < 0 ? 0 : firstUser + 1;
  const boundaries = [start];
  for (let i = start; i < messages.length; i++) if (messages[i].role === "user" && i !== start) boundaries.push(i);
  boundaries.push(messages.length);
  const removable: number[] = [];
  let after = before;
  // Pass 1: evict complete old rounds while preserving keepRecentTurns.
  for (let round = 0; round < boundaries.length - 1 - keepRecentTurns && after > maxCharacters; round++) {
    for (let i = boundaries[round]; i < boundaries[round + 1]; i++) {
      if (messages[i].role !== "system") removable.push(i);
    }
    const removed = new Set(removable);
    after = contextCharacters(messages.filter((_message, index) => !removed.has(index)));
  }
  // Pass 2: if still over budget, relax keepRecentTurns down to 1 so the latest observation survives.
  if (after > maxCharacters && keepRecentTurns > 1) {
    const startRound = Math.max(0, boundaries.length - 1 - keepRecentTurns);
    for (let round = startRound; round < boundaries.length - 2 && after > maxCharacters; round++) {
      for (let i = boundaries[round]; i < boundaries[round + 1]; i++) {
        if (messages[i].role !== "system") removable.push(i);
      }
      const removed = new Set(removable);
      after = contextCharacters(messages.filter((_message, index) => !removed.has(index)));
    }
  }
  const removedSet = new Set(removable);
  const working = messages.filter((_message, index) => !removedSet.has(index));
  // Pass 3: if still over budget, trim oversized tool outputs in the surviving rounds.
  if (after > maxCharacters) {
    for (let i = 0; i < working.length && after > maxCharacters; i++) {
      const msg = working[i];
      if (msg.role === "tool" && typeof msg.content === "string" && msg.content.length > TOOL_MIN_KEEP_CHARS + TOOL_TRUNCATE_MARKER.length) {
        const excess = after - maxCharacters;
        const targetLen = Math.max(TOOL_MIN_KEEP_CHARS, msg.content.length - excess - TOOL_TRUNCATE_MARKER.length);
        working[i] = { ...msg, content: msg.content.slice(0, targetLen) + TOOL_TRUNCATE_MARKER };
        after = contextCharacters(working);
      }
    }
  }
  // Pass 4: if still over budget, trim historical REFERENCE DATA inside the pinned first user turn (never TASK:).
  if (after > maxCharacters && firstUser >= 0) {
    const workingFirstUser = working.findIndex(message => message.role === "user");
    if (workingFirstUser >= 0) {
      const trimmed = trimReferenceDataInMessage(working[workingFirstUser], after - maxCharacters);
      if (trimmed !== working[workingFirstUser]) {
        working[workingFirstUser] = trimmed;
        after = contextCharacters(working);
      }
    }
  }
  if (after > maxCharacters) {
    throw new ContextBudgetExceeded("The task, system instructions and recent observations exceed BROWSER_AGENT_CONTEXT_CHARS. Narrow the input or raise the configured budget.");
  }
  messages.splice(0, messages.length, ...working);
  return { removedMessages: removable.length, before, after };
}
