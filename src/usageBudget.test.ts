import test from "node:test";
import assert from "node:assert/strict";
import {usageBudget} from "./usageBudget";
test("budget estimates never treat unpriced usage as a free or fully known balance",()=>{
 const rows=[{totalTokens:1000,estimatedCostUsd:2},{totalTokens:3000,estimatedCostUsd:null}];
 const partial=usageBudget(rows,"10");
 assert.equal(partial.estimatedSpendUsd,2);assert.equal(partial.unpricedTokens,3000);
 assert.equal(partial.remainingUsd,null);assert.equal(partial.usedPercent,null);
 assert.equal(partial.enforced,false);
 const known=usageBudget(rows.slice(0,1),"10");
 assert.equal(known.remainingUsd,8);assert.equal(known.usedPercent,20);
 assert.equal(usageBudget([{totalTokens:10,estimatedCostUsd:12}],"10").remainingUsd,0);
 assert.equal(usageBudget([],"").limitUsd,null);
 for(const raw of ["-1","0","NaN","Infinity"])assert.throws(()=>usageBudget([],raw));
});
