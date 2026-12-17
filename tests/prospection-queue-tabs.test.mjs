import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// lib/prospection-queue-tabs.ts n'a pas d'import à l'exécution : on le charge seul.
const source = readFileSync(new URL("../lib/prospection-queue-tabs.ts", import.meta.url), "utf8");
const { QUEUE_TABS, QUEUE_TAB_TEXTS, DEFAULT_QUEUE_TAB, readQueueTab, inQueueTab, countQueueTabs } =
  await import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64"));

test("five tabs in the order of the screen, « À appeler » by default", () => {
  assert.deepEqual([...QUEUE_TABS], ["a_appeler", "plus_tard", "rdv_poses", "ecartes", "tous"]);
  assert.equal(DEFAULT_QUEUE_TAB, "a_appeler");
});

test("labels and subtitles of the tabs", () => {
  assert.deepEqual(QUEUE_TABS.map(tab => [QUEUE_TAB_TEXTS[tab].label, QUEUE_TAB_TEXTS[tab].description]), [
    ["À appeler", "À traiter maintenant"],
    ["Plus tard", "Rappel déjà planifié"],
    ["RDV posés", "Passés en transaction"],
    ["Écartés", "À ne plus prospecter"],
    ["Tous", "Tout le segment"],
  ]);
});

test("the work parameter takes today's values as they are", () => {
  for (const tab of QUEUE_TABS) assert.equal(readQueueTab(tab), tab);
});

test("an old value of the work parameter is translated", () => {
  assert.equal(readQueueTab("ACTIONABLE"), "a_appeler");
  assert.equal(readQueueTab("OPPORTUNITY"), "rdv_poses");
  assert.equal(readQueueTab("SNOOZED"), "plus_tard");
  assert.equal(readQueueTab("EXCLUDED"), "ecartes");
  assert.equal(readQueueTab("ALL"), "tous");
});

test("an unknown, empty or inherited value is not a tab", () => {
  for (const value of ["", null, undefined, "unknown", "actionable", "A_APPELER", "toString", "__proto__", "constructor"]) {
    assert.equal(readQueueTab(value), null, String(value));
  }
});

test("a tab shows its own bucket; « Tous » shows everything, customers included", () => {
  assert.equal(inQueueTab("a_appeler", "a_appeler"), true);
  assert.equal(inQueueTab("a_appeler", "plus_tard"), false);
  assert.equal(inQueueTab("plus_tard", "plus_tard"), true);
  assert.equal(inQueueTab("rdv_poses", "rdv_poses"), true);
  assert.equal(inQueueTab("ecartes", "a_appeler"), false);
  // A customer has no bucket: only « Tous » shows it, never « À appeler ».
  assert.equal(inQueueTab("tous", null), true);
  for (const tab of ["a_appeler", "plus_tard", "rdv_poses", "ecartes"]) assert.equal(inQueueTab(tab, null), false, tab);
  for (const bucket of ["a_appeler", "plus_tard", "rdv_poses", "ecartes"]) assert.equal(inQueueTab("tous", bucket), true, bucket);
});

test("the counters: the four buckets add up to « Tous » when there is no customer", () => {
  const buckets = ["a_appeler", "a_appeler", "a_appeler", "plus_tard", "plus_tard", "rdv_poses", "ecartes", "ecartes", "ecartes", "ecartes"];
  const counts = countQueueTabs(buckets);
  assert.deepEqual(counts, { a_appeler: 3, plus_tard: 2, rdv_poses: 1, ecartes: 4, tous: 10 });
  assert.equal(counts.a_appeler + counts.plus_tard + counts.rdv_poses + counts.ecartes, counts.tous);
});

test("the counters: a customer only adds to « Tous »", () => {
  const counts = countQueueTabs(["a_appeler", null, "ecartes", null]);
  assert.deepEqual(counts, { a_appeler: 1, plus_tard: 0, rdv_poses: 0, ecartes: 1, tous: 4 });
});

test("the counters of an empty list are all zero", () => {
  assert.deepEqual(countQueueTabs([]), { a_appeler: 0, plus_tard: 0, rdv_poses: 0, ecartes: 0, tous: 0 });
});

test("the counters agree with the tab filter, tab by tab", () => {
  const buckets = ["a_appeler", null, "plus_tard", "a_appeler", "rdv_poses", "ecartes", null];
  const counts = countQueueTabs(buckets);
  for (const tab of QUEUE_TABS) assert.equal(buckets.filter(bucket => inQueueTab(tab, bucket)).length, counts[tab], tab);
});
