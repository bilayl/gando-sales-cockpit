import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { pathToFileURL } from "node:url";

// The three modules import each other: write them side by side in a temp
// folder (types stripped, imports pointed at the .mjs copies) and load them
// there, like the production code does.
const dir = mkdtempSync(join(tmpdir(), "company-queue-"));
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
const { PROSPECTION_STATUSES, applyCallResult, compareForQueue, queueBucket, readProspection, toHubSpotProperties } = await load("prospection");
const { companyProspection, isWonDeal, mergeWithFreshProspection, summarizeProspection } = await load("company-queue");
const { describeProspection, workBucket } = await load("priority");

const THURSDAY = new Date("2026-12-17T10:00:00Z"); // 11:00 Paris
const FRIDAY_AFTER_9 = new Date("2026-12-18T08:30:00Z"); // 09:30 Paris
const PAST = "2026-12-10T08:00:00Z";
const FUTURE = "2026-12-24T08:00:00Z";

const company = (properties = {}, extra = {}) => ({ id: "1", properties, ...extra });
const bucketOf = (c, now = THURSDAY) => queueBucket(companyProspection(c), now);

// ---------------------------------------------------------------------------
// Fresh HubSpot values against the Cockpit cache
// ---------------------------------------------------------------------------

test("a callback date HubSpot returns empty is not brought back from the cache", () => {
  const cached = { statut_prospection: "À relancer", date_de_rappel: FUTURE, name: "Océan" };
  assert.equal(bucketOf(company(cached)), "plus_tard");

  const merged = mergeWithFreshProspection(cached, { statut_prospection: "À relancer", date_de_rappel: null, name: "Océan" });
  assert.equal("date_de_rappel" in merged, false);
  assert.equal(readProspection({ properties: merged }).rappel, null);
  assert.equal(bucketOf(company(merged)), "a_appeler");

  // HubSpot leaving the property out altogether means the same thing.
  const omitted = mergeWithFreshProspection(cached, { statut_prospection: "À relancer", name: "Océan" });
  assert.equal(bucketOf(company(omitted)), "a_appeler");
});

test("a status HubSpot changed wins over the one in the cache", () => {
  const merged = mergeWithFreshProspection(
    { statut_prospection: "À relancer", date_de_rappel: PAST },
    { statut_prospection: "RDV posé" },
  );
  assert.equal(merged.statut_prospection, "RDV posé");
  assert.equal(bucketOf(company(merged)), "rdv_poses");
});

test("without a HubSpot answer the cache stands", () => {
  const cached = { statut_prospection: "Tentative", date_de_rappel: FUTURE };
  assert.deepEqual(mergeWithFreshProspection(cached, undefined), cached);
});

test("other properties are not cleared by the merge, only the prospection ones", () => {
  const merged = mergeWithFreshProspection(
    { phone: "+33 1 00 00 00 00", city: "Rennes", motif_ecart: "hors_cible" },
    { city: "Nantes", motif_ecart: "" },
  );
  assert.equal(merged.phone, "+33 1 00 00 00 00");
  assert.equal(merged.city, "Nantes");
  assert.equal("motif_ecart" in merged, false);
});

test("a call result read back through a stale cache puts the account where it belongs", () => {
  const stale = { statut_prospection: "Contact établi", date_de_rappel: PAST, lifecyclestage: "lead" };
  const staleState = readProspection({ properties: stale });

  for (const [input, expected] of [
    [{ resultat: "RDV_POSE" }, "rdv_poses"],
    [{ resultat: "ECARTER", motif: "hors_cible" }, "ecartes"],
    [{ resultat: "A_RAPPELER", rappel: FUTURE }, "plus_tard"],
    [{ resultat: "PAS_DE_REPONSE" }, "plus_tard"],
  ]) {
    const written = toHubSpotProperties(applyCallResult(staleState, input, THURSDAY));
    // HubSpot answers with strings, an empty one when the field was cleared.
    const merged = mergeWithFreshProspection(stale, { ...written, lifecyclestage: "lead" });
    assert.equal(bucketOf(company(merged)), expected, input.resultat);
  }
});

test("« Pas de réponse » leaves the queue and comes back at the callback date", () => {
  const state = readProspection({ properties: { statut_prospection: "À contacter" } });
  const written = toHubSpotProperties(applyCallResult(state, { resultat: "PAS_DE_REPONSE" }, THURSDAY));
  const afterCall = company({ ...written });
  assert.equal(bucketOf(afterCall, THURSDAY), "plus_tard");
  assert.equal(bucketOf(afterCall, FRIDAY_AFTER_9), "a_appeler");
});

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

test("a customer is in no work list whatever its status", () => {
  for (const statut of ["À contacter", "Tentative", "Contact établi", "À relancer"]) {
    const customer = company({ statut_prospection: statut, lifecyclestage: "customer", date_de_rappel: PAST });
    assert.equal(bucketOf(customer), null, statut);
    assert.equal(workBucket(companyProspection(customer), THURSDAY), null, statut);
  }
});

test("the server's won-deal flag makes a customer, the properties alone would not", () => {
  const properties = { statut_prospection: "Contact établi", lifecyclestage: "lead" };
  assert.equal(bucketOf(company(properties)), "a_appeler");
  assert.equal(bucketOf(company(properties, { prospection: { client: true } })), null);
  assert.equal(bucketOf(company(properties, { prospection: { client: false } })), "a_appeler");
});

test("a won deal: hs_is_closed_won, the closedwon stage, nothing else", () => {
  assert.equal(isWonDeal({ raw_data: { properties: { hs_is_closed_won: "true" } } }), true);
  assert.equal(isWonDeal({ raw_data: { properties: { hs_is_closed_won: "1" } } }), true);
  assert.equal(isWonDeal({ raw_data: { properties: { hs_is_closed_won: "TRUE" } } }), true);
  assert.equal(isWonDeal({ stage_id: "closedwon", raw_data: { properties: {} } }), true);
  assert.equal(isWonDeal({ raw_data: { properties: { dealstage: "closedwon" } } }), true);
  assert.equal(isWonDeal({ stage_id: "appointmentscheduled", raw_data: { properties: { hs_is_closed_won: "false" } } }), false);
  assert.equal(isWonDeal({ stage_id: "closedlost", raw_data: { properties: {} } }), false);
  assert.equal(isWonDeal({ stage_id: null, raw_data: null }), false);
  assert.equal(isWonDeal({}), false);
});

// ---------------------------------------------------------------------------
// What the route returns, what the screens read
// ---------------------------------------------------------------------------

test("the route returns statut, rappel, motif, tentatives and client, nothing else", () => {
  const state = readProspection({ properties: { statut_prospection: "Écarté", motif_ecart: "hors_cible", nb_tentatives: "2" } });
  assert.deepEqual(summarizeProspection(state), { statut: "Écarté", rappel: null, motif: "hors_cible", tentatives: 2, client: false });
});

test("a legacy status shows translated, and the record is left as it is", () => {
  const legacy = company({ statut_prospection: "Ultérieur", date_de_rappel: FUTURE });
  const before = JSON.stringify(legacy);
  assert.equal(companyProspection(legacy).statut, "À relancer");
  assert.equal(JSON.stringify(legacy), before);
  assert.equal(legacy.properties.statut_prospection, "Ultérieur");
});

test("only the 6 statuses are ever displayed", () => {
  const legacyValues = ["À travailler", "À prospecter", "En prospection", "Conversation", "À recycler", "Démo prévue", "RDV booké", "Opportunité", "Gagné", "Pas intéressé", "Hors cible", "Non qualifié", "Perdu", "", "n'importe quoi"];
  for (const value of legacyValues) {
    assert.ok(PROSPECTION_STATUSES.includes(companyProspection(company({ statut_prospection: value })).statut), value);
  }
});

// ---------------------------------------------------------------------------
// Wording of the work list
// ---------------------------------------------------------------------------

test("buckets of the Prospection filters follow the module", () => {
  const cases = [
    [{ statut_prospection: "À contacter" }, "ACTIONABLE"],
    [{ statut_prospection: "Tentative", date_de_rappel: PAST }, "ACTIONABLE"],
    [{ statut_prospection: "Tentative", date_de_rappel: FUTURE }, "SNOOZED"],
    [{ statut_prospection: "RDV posé" }, "OPPORTUNITY"],
    [{ statut_prospection: "Écarté" }, "EXCLUDED"],
    [{ statut_prospection: "Perdu" }, "EXCLUDED"],
    [{ statut_prospection: "Démo prévue" }, "OPPORTUNITY"],
  ];
  for (const [properties, expected] of cases) {
    assert.equal(describeProspection(companyProspection(company(properties)), THURSDAY).bucket, expected, JSON.stringify(properties));
  }
});

test("priority labels follow the order of the queue", () => {
  const label = properties => describeProspection(companyProspection(company(properties)), THURSDAY).priorityLabel;
  assert.equal(label({ statut_prospection: "À relancer", qualification_source: "meeting_no_show" }), "P1 · RDV manqué");
  assert.equal(label({ statut_prospection: "À relancer", date_de_rappel: PAST }), "P2 · Relance");
  assert.equal(label({ statut_prospection: "Contact établi", date_de_rappel: PAST }), "P2 · Relance");
  assert.equal(label({ statut_prospection: "À relancer" }), "P2 · Relance");
  assert.equal(label({ statut_prospection: "Contact établi" }), "P3 · Contacté");
  assert.equal(label({ statut_prospection: "Tentative" }), "P4 · Recontact");
  assert.equal(label({ statut_prospection: "À contacter" }), "P5 · À contacter");
  assert.equal(label({ statut_prospection: "À contacter", date_de_rappel: PAST }), "P5 · À contacter");
  assert.equal(label({ statut_prospection: "RDV posé" }), "RDV posé");
  assert.equal(label({ statut_prospection: "Tentative", date_de_rappel: FUTURE }), "À échéance");
  assert.equal(label({ statut_prospection: "Écarté" }), "Écarté");
  assert.equal(label({ statut_prospection: "Contact établi", lifecyclestage: "customer" }), "Client");
});

test("the P-numbers of the labels follow the queue order", () => {
  const accounts = [
    { statut_prospection: "À contacter" },
    { statut_prospection: "Tentative", nb_tentatives: "2" },
    { statut_prospection: "Contact établi" },
    { statut_prospection: "À relancer", date_de_rappel: PAST },
    { statut_prospection: "À relancer", qualification_source: "meeting_no_show" },
  ].map(properties => companyProspection(company(properties)));
  const sorted = [...accounts].sort((a, b) => compareForQueue(a, b, THURSDAY));
  const numbers = sorted.map(state => Number(/^P(\d)/.exec(describeProspection(state, THURSDAY).priorityLabel)[1]));
  assert.deepEqual(numbers, [1, 2, 3, 4, 5]);
});

test("reasons say what the module saw", () => {
  const reason = properties => describeProspection(companyProspection(company(properties)), THURSDAY).reason;
  assert.match(reason({ statut_prospection: "À relancer", qualification_source: "meeting_no_show", qualification_next_action_at: FUTURE }), /Prospect absent/);
  assert.equal(reason({ statut_prospection: "Tentative", nb_tentatives: "1" }), "1 tentative sans réponse");
  assert.equal(reason({ statut_prospection: "Tentative", nb_tentatives: "3" }), "3 tentatives sans réponse");
  assert.equal(reason({ statut_prospection: "Pas intéressé" }), "Écarté : Pas intéressé");
  assert.equal(reason({ statut_prospection: "Écarté", motif_ecart: "deja_equipe" }), "Écarté : Déjà équipé");
  assert.equal(reason({ statut_prospection: "Écarté" }), "Compte écarté de la prospection");
  assert.equal(reason({ lifecyclestage: "customer" }), "Compte déjà client");
});

test("a status filter value matches what the table shows", () => {
  // The filter and the table both read companyProspection(...).statut.
  const legacy = company({ statut_prospection: "Démo prévue" });
  assert.equal(companyProspection(legacy).statut, "RDV posé");
});
