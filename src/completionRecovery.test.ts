import test from "node:test";
import assert from "node:assert/strict";
import { CompletionRecovery } from "./completionRecovery";

test("new evidence permits recovery; identical evidence cannot sustain an endless retry loop",()=>{
  const recovery=new CompletionRecovery(2);
  recovery.observe("first receipt");
  assert.equal(recovery.retry(),true);
  assert.equal(recovery.retry(),true);
  assert.equal(recovery.retry(),false);
  recovery.observe("first receipt");
  assert.equal(recovery.retry(),false);
  recovery.observe("new scoped evidence");
  assert.equal(recovery.retry(),true);
  assert.equal(recovery.rejections,1);
});
