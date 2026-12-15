import test from "node:test";
import assert from "node:assert/strict";
import { ContextBudgetExceeded } from "./contextBudget";
import { modelFailureSummary } from "./modelFailure";

test("local context rejection is not reported as an unreachable model", () => {
  const result = modelFailureSummary(new ContextBudgetExceeded("budget exceeded"), "local-test", "budget exceeded");
  assert.match(result, /before it can be sent/);
  assert.doesNotMatch(result, /couldn't reach|API key|connection/i);
});

test("unknown model errors do not invent a connectivity diagnosis", () => {
  const result = modelFailureSummary(new Error("unsupported parameter"), "local-test", "unsupported parameter");
  assert.match(result, /unsupported parameter/);
  assert.doesNotMatch(result, /couldn't reach|heuristic/);
});

test("provider credit failures retain the billing diagnosis", () => {
  assert.match(modelFailureSummary({code:"insufficient_quota"}, "test-model", "quota"), /no API credits available for test-model/);
});
