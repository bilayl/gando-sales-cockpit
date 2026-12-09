import test from "node:test";
import assert from "node:assert/strict";
import { actionStatus, weighted } from "../lib/pipeline-review.ts";
test("Forecast excludes unknown amounts and probabilities", () => {
  assert.equal(weighted(12000,.5),6000);
  assert.equal(weighted(null,.5),null);
  assert.equal(weighted(12000,null),null);
  assert.equal(weighted(12000,0),0);
});
test("Next steps distinguish missing, undated, overdue, upcoming", () => {
  const now=Date.parse("2026-12-09T12:00:00Z");
  assert.equal(actionStatus({nextStep:null,dueAt:null},now),"missing");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:null},now),"undated");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2026-12-08T12:00:00Z"},now),"late");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2026-12-12T12:00:00Z"},now),"week");
  assert.equal(actionStatus({nextStep:"Relancer",dueAt:"2027-01-01T12:00:00Z"},now),"planned");
});
