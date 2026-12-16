import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { pathToFileURL } from "node:url";

// The queue is computed by the status module; the screens word it with
// company-prospection-priority. Load both from a temp folder, like company-queue.test.mjs.
const dir = mkdtempSync(join(tmpdir(), "meeting-no-show-"));
for (const [name, path] of [
  ["prospection", "../lib/crm/prospection.ts"],
  ["company-queue", "../lib/crm/company-queue.ts"],
  ["priority", "../lib/company-prospection-priority.ts"],
]) {
  const source = stripTypeScriptTypes(readFileSync(new URL(path, import.meta.url), "utf8"))
    .replaceAll('"./crm/prospection"', '"./prospection.mjs"')
    .replaceAll('"./prospection"', '"./prospection.mjs"');
  writeFileSync(join(dir, `${name}.mjs`), source);
}
const load = name => import(pathToFileURL(join(dir, `${name}.mjs`)).href);
const { compareForQueue, queueBucket } = await load("prospection");
const { companyProspection } = await load("company-queue");
const { describeProspection } = await load("priority");

const NOW = new Date("2026-11-12T10:00:00Z");

const lead = {
  id: "company-1",
  properties: {
    qualification_status: "À relancer",
    prospecting_status: "À relancer",
    statut_prospection: "À relancer",
    qualification_source: "meeting_no_show",
    qualification_reason: "Prospect absent au rendez-vous — SDR : rappeler",
    qualification_next_action_at: "2030-06-01T09:00:00Z",
    statut_de_lappel: "pas_interesse",
    qualification_last_call_status: "pas_interesse",
  },
};

test("no-show reappears immediately as priority SDR action despite stale call status", () => {
  const state = companyProspection(lead);
  const decision = describeProspection(state, NOW);
  assert.equal(decision.bucket, "ACTIONABLE");
  assert.equal(decision.priorityLabel, "P1 · RDV manqué");
  assert.match(decision.reason, /Prospect absent/);
});

test("no-show comes before an older overdue callback", () => {
  const overdue = companyProspection({
    id: "company-2",
    properties: { statut_prospection: "À relancer", date_de_rappel: "2026-11-01T09:00:00Z" },
  });
  const noShow = companyProspection(lead);
  assert.ok(compareForQueue(noShow, overdue, NOW) < 0);
  assert.ok(compareForQueue(overdue, noShow, NOW) > 0);
});

test("scheduled meeting is excluded from active calling until the appointment", () => {
  const scheduled = { ...lead, properties: { ...lead.properties, statut_prospection: "RDV posé" } };
  const state = companyProspection(scheduled);
  assert.equal(describeProspection(state, NOW).bucket, "OPPORTUNITY");
  assert.equal(queueBucket(state, NOW), "rdv_poses");
});

test("a won client is never reopened as a prospect by a no-show flag", () => {
  const state = companyProspection({ ...lead, properties: { ...lead.properties, lifecyclestage: "customer" } });
  assert.equal(queueBucket(state, NOW), null);
  assert.equal(describeProspection(state, NOW).bucket, null);
});
