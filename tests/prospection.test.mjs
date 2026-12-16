import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Load the real production module, without adding an external test runner to
// Next.js. Node 22+ strips the TypeScript annotations before import.
const source = readFileSync(new URL("../lib/crm/prospection.ts", import.meta.url), "utf8");
const esm = stripTypeScriptTypes(source);
const {
  PROSPECTION_STATUSES,
  DISCARD_REASONS,
  CALL_RESULTS,
  DISCARD_REASON_LABELS,
  CONTACT_QUALITY_LABELS,
  LEGACY_STATUS_MAP,
  ProspectionRuleError,
  readProspection,
  applyCallResult,
  applyManualStatus,
  queueBucket,
  compareForQueue,
  toHubSpotProperties,
  nextBusinessDay,
  addBusinessDays,
} = await import("data:text/javascript;base64," + Buffer.from(esm).toString("base64"));

// Week of 14/12/2026: Monday 14, Thursday 17, Friday 18, Saturday 19, Sunday 20, Monday 21.
// 9:00 Paris is 08:00 UTC in winter.
const THURSDAY = new Date("2026-12-17T10:00:00Z");
const FRIDAY = new Date("2026-12-18T10:00:00Z");
const SATURDAY = new Date("2026-12-19T10:00:00Z");
const SUNDAY = new Date("2026-12-20T10:00:00Z");
const NOW = THURSDAY;

const company = properties => ({ id: "1", properties });
const state = overrides => ({
  statut: "À contacter", rappel: null, motif: null, tentatives: 0, client: false, rdvManque: false, ...overrides,
});

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

test("contract lists: 6 statuses, 7 discard reasons, 6 call results, French labels", () => {
  assert.deepEqual([...PROSPECTION_STATUSES], ["À contacter", "Tentative", "Contact établi", "À relancer", "RDV posé", "Écarté"]);
  assert.deepEqual([...DISCARD_REASONS], ["pas_interesse", "hors_cible", "numero_invalide", "injoignable", "deja_equipe", "transaction_perdue", "autre"]);
  assert.deepEqual(CALL_RESULTS.map(r => r.value), ["RDV_POSE", "A_RAPPELER", "ECHANGE_A_SUIVRE", "PAS_DE_REPONSE", "MAUVAIS_CONTACT", "ECARTER"]);
  for (const reason of DISCARD_REASONS) assert.ok(DISCARD_REASON_LABELS[reason], reason);
  assert.equal(DISCARD_REASON_LABELS.deja_equipe, "Déjà équipé");
  assert.deepEqual(Object.keys(CONTACT_QUALITY_LABELS), ["bon_interlocuteur", "mauvais_contact", "numero_invalide"]);
});

// ---------------------------------------------------------------------------
// Legacy values
// ---------------------------------------------------------------------------

const LEGACY_EXPECTED = [
  ["", "À contacter", null],
  ["À travailler", "À contacter", null],
  ["À contacter", "À contacter", null],
  ["À prospecter", "À contacter", null],
  ["Tentative", "Tentative", null],
  ["En prospection", "Tentative", null],
  ["Contact établi", "Contact établi", null],
  ["Conversation", "Contact établi", null],
  ["À relancer", "À relancer", null],
  ["Ultérieur", "À relancer", null],
  ["À recycler", "À relancer", null],
  ["Démo prévue", "RDV posé", null],
  ["RDV booké", "RDV posé", null],
  ["Opportunité", "RDV posé", null],
  ["Gagné", "RDV posé", null],
  ["Pas intéressé", "Écarté", "pas_interesse"],
  ["Hors cible", "Écarté", "hors_cible"],
  ["Non qualifié", "Écarté", "hors_cible"],
  ["Perdu", "Écarté", "autre"],
  ["RDV posé", "RDV posé", null],
  ["Écarté", "Écarté", null],
];

test("legacy statut_prospection values translate line by line", () => {
  for (const [value, statut, motif] of LEGACY_EXPECTED) {
    const read = readProspection(company({ statut_prospection: value }));
    assert.equal(read.statut, statut, `statut for « ${value} »`);
    assert.equal(read.motif, motif, `motif for « ${value} »`);
  }
  // Every key of the exported map is covered by the table above.
  const covered = new Set(LEGACY_EXPECTED.map(([value]) => value));
  for (const key of Object.keys(LEGACY_STATUS_MAP)) assert.ok(covered.has(key), `untested map key « ${key} »`);
});

test("missing, unknown or differently written statuses", () => {
  assert.equal(readProspection(company({})).statut, "À contacter");
  assert.equal(readProspection(company({ statut_prospection: null })).statut, "À contacter");
  assert.equal(readProspection(company({ statut_prospection: "Valeur inconnue" })).statut, "À contacter");
  assert.equal(readProspection(company({ statut_prospection: "  a relancer " })).statut, "À relancer");
  assert.equal(readProspection(null).statut, "À contacter");
});

test("hs_lead_status no longer drives the status, nor do call statuses that are not a discard flag", () => {
  for (const props of [
    { hs_lead_status: "CONNECTED" },
    { hs_lead_status: "UNQUALIFIED" },
    { statut_de_lappel: "nrp" },
    { statut_de_lappel: "a_une_date_ulterieure" },
    { statut_de_lappel: "a_rappeler", hs_lead_status: "BAD_TIMING" },
  ]) {
    const read = readProspection(company(props));
    assert.equal(read.statut, "À contacter", JSON.stringify(props));
    assert.equal(read.motif, null, JSON.stringify(props));
  }
});

// ---------------------------------------------------------------------------
// Old discard flags in statut_de_lappel
// ---------------------------------------------------------------------------

test("an old discard flag reads as « Écarté » when the account has no current status", () => {
  const cases = [
    // [statut_prospection, statut_de_lappel, expected motif]
    [undefined, "pas_interesse", "pas_interesse"],
    ["", "hors_cible", "hors_cible"],
    [null, "numero_invalide", "numero_invalide"],
    ["À travailler", "numero_invalide", "numero_invalide"],
    ["À prospecter", "pas_interesse", "pas_interesse"],
    ["Valeur inconnue", "hors_cible", "hors_cible"],
    // Written differently: label, case, accents, spaces.
    ["À travailler", "Numéro invalide", "numero_invalide"],
    ["À travailler", " PAS_INTERESSE ", "pas_interesse"],
    ["À travailler", "hors cible", "hors_cible"],
  ];
  for (const [statut, flag, motif] of cases) {
    const read = readProspection(company({ statut_prospection: statut, statut_de_lappel: flag }));
    assert.equal(read.statut, "Écarté", `${statut} + ${flag}`);
    assert.equal(read.motif, motif, `${statut} + ${flag}`);
    assert.equal(queueBucket(read, NOW), "ecartes", `${statut} + ${flag}`);
  }
});

test("several old flags give the motif of the first in the order pas_interesse, hors_cible, numero_invalide", () => {
  const motif = flags => readProspection(company({ statut_de_lappel: flags })).motif;
  assert.equal(motif("pas_interesse;hors_cible"), "pas_interesse");
  assert.equal(motif("hors_cible;pas_interesse"), "pas_interesse");
  assert.equal(motif("numero_invalide;hors_cible"), "hors_cible");
  assert.equal(motif("nrp;numero_invalide"), "numero_invalide");
});

test("an old flag is matched whole, not as a piece of another value", () => {
  for (const flag of ["pas_interesse_pour_le_moment", "non_hors_cible", "numero_invalide_2"]) {
    assert.equal(readProspection(company({ statut_de_lappel: flag })).statut, "À contacter", flag);
  }
});

test("a current status wins over an old discard flag", () => {
  for (const statut of PROSPECTION_STATUSES) {
    for (const flag of ["pas_interesse", "hors_cible", "numero_invalide"]) {
      assert.equal(
        readProspection(company({ statut_prospection: statut, statut_de_lappel: flag })).statut,
        statut,
        `${statut} + ${flag}`,
      );
    }
  }
  // Written differently, still a current status.
  assert.equal(readProspection(company({ statut_prospection: "  a contacter ", statut_de_lappel: "pas_interesse" })).statut, "À contacter");
});

test("an old value that reads as another status than « À contacter » is not touched by an old flag", () => {
  const expected = [
    ["Tentative", "Tentative"], ["En prospection", "Tentative"], ["Ultérieur", "À relancer"],
    ["Opportunité", "RDV posé"], ["Démo prévue", "RDV posé"], ["Conversation", "Contact établi"],
  ];
  for (const [value, statut] of expected) {
    assert.equal(readProspection(company({ statut_prospection: value, statut_de_lappel: "pas_interesse" })).statut, statut, value);
  }
  // An old value that already reads as « Écarté » keeps its own motif.
  const lost = readProspection(company({ statut_prospection: "Perdu", statut_de_lappel: "pas_interesse" }));
  assert.equal(lost.statut, "Écarté");
  assert.equal(lost.motif, "autre");
});

test("motif_ecart wins over the motif of an old flag", () => {
  const read = readProspection(company({ statut_de_lappel: "pas_interesse", motif_ecart: "deja_equipe" }));
  assert.equal(read.statut, "Écarté");
  assert.equal(read.motif, "deja_equipe");
});

test("an account flagged by an old discard can be reactivated, or called, without touching the old field", () => {
  const props = { statut_prospection: "À travailler", statut_de_lappel: "numero_invalide" };
  const flagged = readProspection(company(props));
  assert.equal(flagged.statut, "Écarté");

  const reactivated = applyManualStatus(flagged, { statut: "À contacter" }, NOW);
  const afterEdit = readProspection(company({ ...props, ...toHubSpotProperties(reactivated) }));
  assert.equal(afterEdit.statut, "À contacter");
  assert.equal(afterEdit.motif, null);
  assert.equal(queueBucket(afterEdit, NOW), "a_appeler");

  const called = applyCallResult(flagged, { resultat: "PAS_DE_REPONSE" }, NOW);
  const afterCall = readProspection(company({ ...props, ...toHubSpotProperties(called) }));
  assert.equal(afterCall.statut, "Tentative");
});

test("motif_ecart wins over the motif of the legacy status, unknown motifs are ignored", () => {
  assert.equal(readProspection(company({ statut_prospection: "Écarté", motif_ecart: "deja_equipe" })).motif, "deja_equipe");
  assert.equal(readProspection(company({ statut_prospection: "Perdu", motif_ecart: "injoignable" })).motif, "injoignable");
  assert.equal(readProspection(company({ statut_prospection: "Perdu", motif_ecart: "n_importe_quoi" })).motif, "autre");
});

test("attempt counter comes from nb_tentatives, 0 when empty or invalid", () => {
  assert.equal(readProspection(company({ nb_tentatives: "3" })).tentatives, 3);
  assert.equal(readProspection(company({ nb_tentatives: "" })).tentatives, 0);
  assert.equal(readProspection(company({ nb_tentatives: "abc" })).tentatives, 0);
  assert.equal(readProspection(company({ nb_tentatives: "-2" })).tentatives, 0);
});

// ---------------------------------------------------------------------------
// Callback date
// ---------------------------------------------------------------------------

test("callback date: date_de_rappel first, then the local date, then notes_next_activity_date", () => {
  const all = {
    date_de_rappel: "2026-12-22T09:00:00.000Z",
    qualification_next_action_at: "2026-12-20T09:00:00.000Z",
    notes_next_activity_date: "2026-12-19T09:00:00.000Z",
  };
  assert.equal(readProspection(company(all)).rappel, "2026-12-22T09:00:00.000Z");
  assert.equal(readProspection(company({ ...all, date_de_rappel: "" })).rappel, "2026-12-20T09:00:00.000Z");
  assert.equal(readProspection(company({ notes_next_activity_date: all.notes_next_activity_date })).rappel, "2026-12-19T09:00:00.000Z");
  assert.equal(readProspection(company({})).rappel, null);
});

test("callback date reads millisecond timestamps and ISO dates, skips invalid ones", () => {
  const ms = String(Date.parse("2026-12-22T09:00:00.000Z"));
  assert.equal(readProspection(company({ date_de_rappel: ms })).rappel, "2026-12-22T09:00:00.000Z");
  assert.equal(
    readProspection(company({ date_de_rappel: "pas une date", qualification_next_action_at: "2026-12-20T09:00:00Z" })).rappel,
    "2026-12-20T09:00:00.000Z",
  );
});

test("local cache row: raw_data.properties plus qualification columns", () => {
  const row = {
    hubspot_id: "42",
    raw_data: { properties: { statut_prospection: "À relancer", date_de_rappel: null, lifecyclestage: "lead" } },
    qualification_next_action_at: "2026-12-16T08:00:00.000Z",
    qualification_source: "meeting_no_show",
    prospecting_status: "À relancer",
  };
  const read = readProspection(row);
  assert.equal(read.statut, "À relancer");
  assert.equal(read.rappel, "2026-12-16T08:00:00.000Z");
  assert.equal(read.rdvManque, true);
  assert.equal(read.client, false);
});

test("rdvManque needs the missed-meeting source and the « À relancer » status", () => {
  assert.equal(readProspection(company({ statut_prospection: "À relancer", qualification_source: "meeting_no_show" })).rdvManque, true);
  assert.equal(readProspection(company({ statut_prospection: "Ultérieur", qualification_source: "meeting_no_show" })).rdvManque, true);
  assert.equal(readProspection(company({ statut_prospection: "Tentative", qualification_source: "meeting_no_show" })).rdvManque, false);
  assert.equal(readProspection(company({ statut_prospection: "À relancer", qualification_source: "sync" })).rdvManque, false);
});

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

test("customer: lifecycle stage, legacy « Gagné » on any status field, or a won deal", () => {
  assert.equal(readProspection(company({ lifecyclestage: "customer" })).client, true);
  assert.equal(readProspection(company({ lifecyclestage: "Customer" })).client, true);
  assert.equal(readProspection(company({ statut_prospection: "Gagné" })).client, true);
  assert.equal(readProspection(company({ qualification_status: "Gagné" })).client, true);
  assert.equal(readProspection(company({ prospecting_status: "Gagné" })).client, true);
  assert.equal(readProspection(company({ statut_prospection: "Tentative" }), { hasWonDeal: true }).client, true);
  assert.equal(readProspection(company({ statut_prospection: "Tentative", lifecyclestage: "lead" })).client, false);
});

test("a customer is in no work bucket, whatever its status", () => {
  for (const statut of PROSPECTION_STATUSES) {
    assert.equal(queueBucket(state({ statut, client: true }), NOW), null, statut);
    assert.equal(queueBucket(state({ statut, client: true, rappel: "2026-12-01T08:00:00.000Z" }), NOW), null, statut);
  }
  const customers = [
    company({ statut_prospection: "Tentative", lifecyclestage: "customer" }),
    company({ statut_prospection: "À contacter", qualification_status: "Gagné" }),
  ];
  for (const record of customers) assert.equal(queueBucket(readProspection(record), NOW), null);
  assert.equal(queueBucket(readProspection(company({ statut_prospection: "À contacter" }), { hasWonDeal: true }), NOW), null);
});

// ---------------------------------------------------------------------------
// Call results
// ---------------------------------------------------------------------------

test("RDV_POSE: « RDV posé », callback cleared, counter reset", () => {
  const next = applyCallResult(state({ statut: "Tentative", tentatives: 3, rappel: "2026-12-18T08:00:00.000Z" }), { resultat: "RDV_POSE" }, NOW);
  assert.deepEqual(next, { statut: "RDV posé", rappel: null, motif: null, tentatives: 0, client: false, rdvManque: false, qualiteContact: null });
});

test("A_RAPPELER: « À relancer » at the given future date, the date is required", () => {
  const next = applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "2026-12-22T14:30:00+01:00" }, NOW);
  assert.equal(next.statut, "À relancer");
  assert.equal(next.rappel, "2026-12-22T13:30:00.000Z");
  assert.equal(next.tentatives, 0);
  assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER" }, NOW), err => err instanceof ProspectionRuleError && err.code === "RAPPEL_MANQUANT");
  assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "" }, NOW), { code: "RAPPEL_MANQUANT" });
});

test("ECHANGE_A_SUIVRE: « Contact établi », given date or D+3 at 9:00 moved off weekends", () => {
  const given = applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE", rappel: "2026-12-23T08:00:00.000Z" }, NOW);
  assert.equal(given.statut, "Contact établi");
  assert.equal(given.rappel, "2026-12-23T08:00:00.000Z");
  // Monday 14 + 3 = Thursday 17.
  assert.equal(applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE" }, new Date("2026-12-14T10:00:00Z")).rappel, "2026-12-17T08:00:00.000Z");
  // Thursday 17 + 3 = Sunday 20, moved to Monday 21.
  assert.equal(applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE" }, THURSDAY).rappel, "2026-12-21T08:00:00.000Z");
  // Wednesday 16 + 3 = Saturday 19, moved to Monday 21.
  assert.equal(applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE", rappel: null }, new Date("2026-12-16T10:00:00Z")).rappel, "2026-12-21T08:00:00.000Z");
});

test("PAS_DE_REPONSE: « Tentative », next business day at 9:00, counter +1", () => {
  const next = applyCallResult(state({ statut: "Tentative", tentatives: 1 }), { resultat: "PAS_DE_REPONSE" }, THURSDAY);
  assert.equal(next.statut, "Tentative");
  assert.equal(next.rappel, "2026-12-18T08:00:00.000Z");
  assert.equal(next.tentatives, 2);
  assert.equal(next.qualiteContact, null);
});

test("PAS_DE_REPONSE the fifth time: « À relancer » 30 days later, counter stays at 5", () => {
  const fifth = applyCallResult(state({ statut: "Tentative", tentatives: 4 }), { resultat: "PAS_DE_REPONSE" }, THURSDAY);
  assert.equal(fifth.statut, "À relancer");
  assert.equal(fifth.tentatives, 5);
  // Thursday 17/12 + 30 days = Saturday 16/01/2027, moved to Monday 18/01 at 9:00 Paris.
  assert.equal(fifth.rappel, "2027-01-18T08:00:00.000Z");

  const again = applyCallResult(fifth, { resultat: "PAS_DE_REPONSE" }, THURSDAY);
  assert.equal(again.statut, "À relancer");
  assert.equal(again.tentatives, 5);

  // Any other result resets the counter.
  assert.equal(applyCallResult(fifth, { resultat: "ECHANGE_A_SUIVRE" }, THURSDAY).tentatives, 0);
  assert.equal(applyCallResult(state({ tentatives: 3 }), { resultat: "MAUVAIS_CONTACT" }, THURSDAY).tentatives, 0);
});

test("MAUVAIS_CONTACT: « À relancer » next business day, contact quality « mauvais contact »", () => {
  const next = applyCallResult(state({ statut: "Contact établi" }), { resultat: "MAUVAIS_CONTACT" }, FRIDAY);
  assert.equal(next.statut, "À relancer");
  assert.equal(next.rappel, "2026-12-21T08:00:00.000Z");
  assert.equal(next.qualiteContact, "mauvais_contact");
});

test("ECARTER: « Écarté », callback cleared, motif required and checked", () => {
  const next = applyCallResult(state({ rappel: "2026-12-18T08:00:00.000Z" }), { resultat: "ECARTER", motif: "hors_cible" }, NOW);
  assert.equal(next.statut, "Écarté");
  assert.equal(next.rappel, null);
  assert.equal(next.motif, "hors_cible");
  assert.throws(() => applyCallResult(state(), { resultat: "ECARTER" }, NOW), err => err instanceof ProspectionRuleError && err.code === "MOTIF_MANQUANT");
  assert.throws(() => applyCallResult(state(), { resultat: "ECARTER", motif: "" }, NOW), { code: "MOTIF_MANQUANT" });
  assert.throws(() => applyCallResult(state(), { resultat: "ECARTER", motif: "fâché" }, NOW), { code: "MOTIF_INVALIDE" });
});

test("rule errors: past or invalid callback date, French message shown as is", () => {
  let error;
  try {
    applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "2026-12-17T09:59:00Z" }, NOW);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof ProspectionRuleError);
  assert.ok(error instanceof Error);
  assert.equal(error.code, "RAPPEL_PASSE");
  assert.equal(error.message, "La date de rappel doit être dans le futur.");
  assert.throws(() => applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE", rappel: NOW.toISOString() }, NOW), { code: "RAPPEL_PASSE" });
  assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "demain" }, NOW), { code: "RAPPEL_INVALIDE" });
  assert.throws(() => applyCallResult(state(), { resultat: "RACCROCHE" }, NOW), { code: "RESULTAT_INCONNU" });
});

test("a call result keeps the customer flag and closes the missed-meeting marker", () => {
  const next = applyCallResult(state({ statut: "À relancer", client: true, rdvManque: true }), { resultat: "PAS_DE_REPONSE" }, NOW);
  assert.equal(next.client, true);
  assert.equal(next.rdvManque, false);
});

// ---------------------------------------------------------------------------
// Manual edit
// ---------------------------------------------------------------------------

const DATED = state({ statut: "Tentative", rappel: "2026-12-10T08:00:00.000Z", motif: null, tentatives: 3 });
const FUTURE = "2026-12-22T08:00:00.000Z";

test("manual edit: each of the 6 statuses", () => {
  const from = state({ statut: "Tentative", rappel: FUTURE, tentatives: 2, rdvManque: true });
  assert.deepEqual(applyManualStatus(from, { statut: "À contacter" }, NOW),
    { client: false, rdvManque: false, statut: "À contacter", rappel: null, motif: null, tentatives: 0 });
  assert.deepEqual(applyManualStatus(from, { statut: "Tentative" }, NOW),
    { client: false, rdvManque: false, statut: "Tentative", rappel: FUTURE, motif: null, tentatives: 2 });
  assert.deepEqual(applyManualStatus(from, { statut: "Contact établi" }, NOW),
    { client: false, rdvManque: false, statut: "Contact établi", rappel: FUTURE, motif: null, tentatives: 0 });
  assert.deepEqual(applyManualStatus(from, { statut: "À relancer" }, NOW),
    { client: false, rdvManque: false, statut: "À relancer", rappel: FUTURE, motif: null, tentatives: 2 });
  assert.deepEqual(applyManualStatus(from, { statut: "RDV posé", rappel: FUTURE }, NOW),
    { client: false, rdvManque: false, statut: "RDV posé", rappel: null, motif: null, tentatives: 0 });
  assert.deepEqual(applyManualStatus(from, { statut: "Écarté", motif: "hors_cible", rappel: FUTURE }, NOW),
    { client: false, rdvManque: false, statut: "Écarté", rappel: null, motif: "hors_cible", tentatives: 0 });
});

test("manual edit: date kept, cleared, replaced, past or invalid", () => {
  // Kept as is, even overdue.
  assert.equal(applyManualStatus(DATED, { statut: "À relancer" }, NOW).rappel, "2026-12-10T08:00:00.000Z");
  assert.equal(applyManualStatus(DATED, { statut: "Contact établi", rappel: null }, NOW).rappel, null);
  assert.equal(applyManualStatus(DATED, { statut: "Contact établi", rappel: "" }, NOW).rappel, null);
  assert.equal(applyManualStatus(DATED, { statut: "Tentative", rappel: "2026-12-22T09:00" }, NOW).rappel, FUTURE);
  assert.throws(() => applyManualStatus(DATED, { statut: "À relancer", rappel: "2026-12-16T08:00:00Z" }, NOW),
    { code: "RAPPEL_PASSE", message: "La date de rappel doit être dans le futur." });
  assert.throws(() => applyManualStatus(DATED, { statut: "À relancer", rappel: "demain" }, NOW),
    { code: "RAPPEL_INVALIDE", message: "La date de rappel n’est pas valide." });
  // A date given with a status that carries none is ignored, even an invalid one.
  assert.equal(applyManualStatus(DATED, { statut: "À contacter", rappel: "demain" }, NOW).rappel, null);
});

test("manual edit: motif required, kept when already discarded, invalid refused", () => {
  assert.throws(() => applyManualStatus(DATED, { statut: "Écarté" }, NOW),
    { code: "MOTIF_MANQUANT", message: "Choisissez un motif pour écarter ce compte." });
  assert.throws(() => applyManualStatus(DATED, { statut: "Écarté", motif: "  " }, NOW), { code: "MOTIF_MANQUANT" });
  assert.throws(() => applyManualStatus(DATED, { statut: "Écarté", motif: "fache" }, NOW),
    { code: "MOTIF_INVALIDE", message: "Ce motif d’écart n’existe pas." });
  const discarded = state({ statut: "Écarté", motif: "deja_equipe" });
  assert.equal(applyManualStatus(discarded, { statut: "Écarté" }, NOW).motif, "deja_equipe");
  assert.equal(applyManualStatus(discarded, { statut: "Écarté", motif: "autre" }, NOW).motif, "autre");
  assert.throws(() => applyManualStatus(state({ statut: "Écarté", motif: null }), { statut: "Écarté" }, NOW), { code: "MOTIF_MANQUANT" });
  // The motif only lives with « Écarté ».
  assert.equal(applyManualStatus(discarded, { statut: "À contacter", motif: "autre" }, NOW).motif, null);
});

test("manual edit: counter kept for « Tentative » and « À relancer », reset otherwise", () => {
  const counted = state({ statut: "Tentative", tentatives: 4 });
  assert.equal(applyManualStatus(counted, { statut: "Tentative" }, NOW).tentatives, 4);
  assert.equal(applyManualStatus(counted, { statut: "À relancer" }, NOW).tentatives, 4);
  for (const statut of ["À contacter", "Contact établi", "RDV posé"]) {
    assert.equal(applyManualStatus(counted, { statut }, NOW).tentatives, 0, statut);
  }
  assert.equal(applyManualStatus(counted, { statut: "Écarté", motif: "autre" }, NOW).tentatives, 0);
});

test("manual edit: keeps the customer flag, clears the missed-meeting marker, refuses an unknown status", () => {
  const next = applyManualStatus(state({ statut: "À relancer", client: true, rdvManque: true }), { statut: "À relancer" }, NOW);
  assert.equal(next.client, true);
  assert.equal(next.rdvManque, false);
  let error;
  try { applyManualStatus(state(), { statut: "Gagné" }, NOW); } catch (e) { error = e; }
  assert.ok(error instanceof ProspectionRuleError);
  assert.equal(error.code, "STATUT_INCONNU");
  assert.equal(error.message, "Statut de prospection inconnu.");
});

// ---------------------------------------------------------------------------
// Business days
// ---------------------------------------------------------------------------

test("next business day after a Thursday, a Friday, a Saturday and a Sunday", () => {
  assert.equal(nextBusinessDay(THURSDAY), "2026-12-18T08:00:00.000Z");
  assert.equal(nextBusinessDay(FRIDAY), "2026-12-21T08:00:00.000Z");
  assert.equal(nextBusinessDay(SATURDAY), "2026-12-21T08:00:00.000Z");
  assert.equal(nextBusinessDay(SUNDAY), "2026-12-21T08:00:00.000Z");
});

test("business days follow the Paris date and summer time", () => {
  // Thursday 23:30 UTC is already Friday 00:30 in Paris: next business day is Monday.
  assert.equal(nextBusinessDay(new Date("2026-12-17T23:30:00Z")), "2026-12-21T08:00:00.000Z");
  // Summer: 9:00 Paris is 07:00 UTC. Friday 26/06/2026 gives Monday 29/06.
  assert.equal(nextBusinessDay(new Date("2026-06-26T12:00:00Z")), "2026-06-29T07:00:00.000Z");
  // Friday 27/03/2026, the clocks change on Sunday 29: Monday 30/03 at 9:00 CEST.
  assert.equal(nextBusinessDay(new Date("2026-03-27T12:00:00Z")), "2026-03-30T07:00:00.000Z");
});

test("addBusinessDays counts weekdays only", () => {
  assert.equal(addBusinessDays(THURSDAY, 1), "2026-12-18T08:00:00.000Z");
  assert.equal(addBusinessDays(THURSDAY, 2), "2026-12-21T08:00:00.000Z");
  assert.equal(addBusinessDays(THURSDAY, 5), "2026-12-24T08:00:00.000Z");
  assert.equal(addBusinessDays(THURSDAY, 0), "2026-12-17T08:00:00.000Z");
  assert.equal(addBusinessDays(SATURDAY, 0), "2026-12-21T08:00:00.000Z");
});

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

test("queue buckets by status and callback date", () => {
  const past = "2026-12-16T08:00:00.000Z";
  const future = "2026-12-21T08:00:00.000Z";
  assert.equal(queueBucket(state({ statut: "À contacter" }), NOW), "a_appeler");
  assert.equal(queueBucket(state({ statut: "À contacter", rappel: future }), NOW), "a_appeler");
  for (const statut of ["Tentative", "Contact établi", "À relancer"]) {
    assert.equal(queueBucket(state({ statut }), NOW), "a_appeler", `${statut} without date`);
    assert.equal(queueBucket(state({ statut, rappel: past }), NOW), "a_appeler", `${statut} overdue`);
    assert.equal(queueBucket(state({ statut, rappel: NOW.toISOString() }), NOW), "a_appeler", `${statut} due now`);
    assert.equal(queueBucket(state({ statut, rappel: future }), NOW), "plus_tard", `${statut} later`);
  }
});

test("« RDV posé » and « Écarté » are never in « à appeler »", () => {
  for (const rappel of [null, "2026-12-01T08:00:00.000Z", "2026-12-30T08:00:00.000Z"]) {
    assert.equal(queueBucket(state({ statut: "RDV posé", rappel }), NOW), "rdv_poses");
    assert.equal(queueBucket(state({ statut: "Écarté", rappel, motif: "autre" }), NOW), "ecartes");
  }
});

test("queue order on 6 accounts", () => {
  const accounts = [
    { name: "a-contacter", ...state({ statut: "À contacter" }) },
    { name: "tentative", ...state({ statut: "Tentative" }) },
    { name: "rappel-recent", ...state({ statut: "À relancer", rappel: "2026-12-17T08:00:00.000Z" }) },
    { name: "contact-etabli", ...state({ statut: "Contact établi" }) },
    { name: "rdv-manque", ...state({ statut: "À relancer", rappel: "2026-12-17T09:00:00.000Z", rdvManque: true }) },
    { name: "rappel-ancien", ...state({ statut: "Tentative", rappel: "2026-12-10T08:00:00.000Z" }) },
  ];
  const ordered = [...accounts].sort((a, b) => compareForQueue(a, b, NOW)).map(account => account.name);
  assert.deepEqual(ordered, ["rdv-manque", "rappel-ancien", "rappel-recent", "contact-etabli", "tentative", "a-contacter"]);
});

test("a missed meeting comes before an older overdue callback", () => {
  const oldCallback = state({ statut: "À relancer", rappel: "2026-11-01T08:00:00.000Z" });
  const missedMeeting = state({ statut: "À relancer", rappel: "2026-12-17T09:00:00.000Z", rdvManque: true });
  assert.ok(compareForQueue(missedMeeting, oldCallback, NOW) < 0);
  assert.ok(compareForQueue(oldCallback, missedMeeting, NOW) > 0);
  // Read from a real record too.
  const fromRecord = readProspection({
    raw_data: { properties: { statut_prospection: "À relancer" } },
    qualification_source: "meeting_no_show",
    qualification_next_action_at: "2026-12-17T09:59:00.000Z",
  });
  assert.equal(queueBucket(fromRecord, NOW), "a_appeler");
  assert.ok(compareForQueue(fromRecord, oldCallback, NOW) < 0);
});

test("ties keep the input order", () => {
  const accounts = ["a", "b", "c"].map(name => ({ name, ...state({ statut: "Tentative" }) }));
  const ordered = [...accounts].sort((a, b) => compareForQueue(a, b, NOW)).map(account => account.name);
  assert.deepEqual(ordered, ["a", "b", "c"]);
});

test("« À relancer » without date comes after the dated overdue callbacks, before « Contact établi »", () => {
  const dated = state({ statut: "Tentative", rappel: "2026-12-16T08:00:00.000Z" });
  const undated = state({ statut: "À relancer" });
  const contact = state({ statut: "Contact établi" });
  assert.ok(compareForQueue(dated, undated, NOW) < 0);
  assert.ok(compareForQueue(undated, contact, NOW) < 0);
});

test("buckets sort as à appeler, plus tard, RDV posés, écartés, then customers; plus tard by nearest date", () => {
  const later = state({ statut: "Tentative", rappel: "2026-12-30T08:00:00.000Z" });
  const sooner = state({ statut: "Tentative", rappel: "2026-12-21T08:00:00.000Z" });
  const toCall = state({ statut: "À contacter" });
  const meeting = state({ statut: "RDV posé" });
  const discarded = state({ statut: "Écarté", motif: "autre" });
  const customer = state({ statut: "À contacter", client: true });
  const ordered = [customer, discarded, meeting, later, sooner, toCall].sort((a, b) => compareForQueue(a, b, NOW));
  assert.deepEqual(ordered, [toCall, sooner, later, meeting, discarded, customer]);
});

// ---------------------------------------------------------------------------
// HubSpot properties
// ---------------------------------------------------------------------------

test("toHubSpotProperties writes the 4 fields, empty strings clear a field", () => {
  assert.deepEqual(
    toHubSpotProperties(state({ statut: "Tentative", rappel: "2026-12-18T08:00:00.000Z", tentatives: 2 })),
    { statut_prospection: "Tentative", date_de_rappel: "2026-12-18T08:00:00.000Z", motif_ecart: "", nb_tentatives: "2" },
  );
  assert.deepEqual(
    toHubSpotProperties(state({ statut: "Écarté", motif: "hors_cible" })),
    { statut_prospection: "Écarté", date_de_rappel: "", motif_ecart: "hors_cible", nb_tentatives: "0" },
  );
});

test("a call result written then read back gives the same state", () => {
  const next = applyCallResult(state({ statut: "Tentative", tentatives: 1 }), { resultat: "PAS_DE_REPONSE" }, NOW);
  const reread = readProspection(company(toHubSpotProperties(next)));
  assert.equal(reread.statut, next.statut);
  assert.equal(reread.rappel, next.rappel);
  assert.equal(reread.tentatives, next.tentatives);
  assert.equal(reread.motif, null);
});

// ---------------------------------------------------------------------------
// Corrupt or unusual input
// ---------------------------------------------------------------------------

test("an out-of-range numeric date is ignored instead of crashing the read", () => {
  const read = readProspection(company({ date_de_rappel: "99999999999999999999", qualification_next_action_at: "2026-12-20T09:00:00Z" }));
  assert.equal(read.rappel, "2026-12-20T09:00:00.000Z");
  assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "99999999999999999" }, NOW), { code: "RAPPEL_INVALIDE" });
});

test("a date-time without offset is Paris time, a date alone is UTC midnight", () => {
  // 22/12 14:30 in Paris is 13:30 UTC in winter, whatever the server's time zone.
  const next = applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "2026-12-22T14:30" }, NOW);
  assert.equal(next.rappel, "2026-12-22T13:30:00.000Z");
  assert.equal(readProspection(company({ date_de_rappel: "2026-07-01 09:15:30" })).rappel, "2026-07-01T07:15:30.000Z");
  assert.equal(readProspection(company({ date_de_rappel: "2026-12-22" })).rappel, "2026-12-22T00:00:00.000Z");
});

test("addBusinessDays refuses a count that is not a finite number of days", () => {
  assert.throws(() => addBusinessDays(SATURDAY, Number.NaN), RangeError);
  assert.throws(() => addBusinessDays(SATURDAY, Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => addBusinessDays(SATURDAY, -1), RangeError);
  assert.throws(() => addBusinessDays(THURSDAY, 1.5), RangeError);
});

test("« Gagné » written without accent or in capitals still marks a customer", () => {
  assert.equal(readProspection(company({ statut_prospection: "Gagne" })).client, true);
  assert.equal(readProspection(company({ qualification_status: "GAGNÉ" })).client, true);
});

test("prototype keys are not legacy statuses", () => {
  for (const value of ["constructor", "__proto__", "toString"]) {
    assert.equal(readProspection(company({ statut_prospection: value })).statut, "À contacter", value);
  }
});

test("a blank motif is a missing motif", () => {
  assert.throws(() => applyCallResult(state(), { resultat: "ECARTER", motif: "   " }, NOW), { code: "MOTIF_MANQUANT" });
});

test("a missed meeting stays in « à appeler » even with a future callback date", () => {
  const missed = readProspection({
    raw_data: { properties: { statut_prospection: "À relancer", date_de_rappel: "2026-12-30T08:00:00.000Z" } },
    qualification_source: "meeting_no_show",
  });
  assert.equal(missed.rdvManque, true);
  assert.equal(queueBucket(missed, NOW), "a_appeler");
  const overdue = state({ statut: "Tentative", rappel: "2026-12-01T08:00:00.000Z" });
  assert.ok(compareForQueue(missed, overdue, NOW) < 0);
  // A customer is still excluded.
  assert.equal(queueBucket({ ...missed, client: true }, NOW), null);
});

test("an offset-less date-time with impossible parts is refused, not rolled over", () => {
  for (const rappel of ["2026-13-01T10:00", "2026-12-22T25:00", "2026-12-32T10:00", "2026-11-31T10:00", "2026-12-22T14:61"]) {
    assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER", rappel }, NOW), { code: "RAPPEL_INVALIDE" }, rappel);
  }
  assert.equal(readProspection(company({ date_de_rappel: "2026-13-01T10:00" })).rappel, null);
  assert.equal(readProspection(company({ date_de_rappel: "2028-02-29T10:00" })).rappel, "2028-02-29T09:00:00.000Z");
});

test("D+3 and the 30-day pause land at 9:00 Paris across a clock change", () => {
  // Thursday 26/03/2026 + 3 = Sunday 29 (clocks go forward), moved to Monday 30 at 9:00 CEST.
  assert.equal(applyCallResult(state(), { resultat: "ECHANGE_A_SUIVRE" }, new Date("2026-03-26T10:00:00Z")).rappel, "2026-03-30T07:00:00.000Z");
  // Friday 09/10/2026 + 30 days = Sunday 08/11 (after the clocks go back), moved to Monday 09/11 at 9:00 CET.
  const fifth = applyCallResult(state({ statut: "Tentative", tentatives: 4 }), { resultat: "PAS_DE_REPONSE" }, new Date("2026-10-09T10:00:00Z"));
  assert.equal(fifth.rappel, "2026-11-09T08:00:00.000Z");
});

test("a day the month does not have is refused in every date format", () => {
  for (const rappel of ["2027-02-30", "2026-04-31", "2026-02-30T10:00Z", "2026-02-30T10:00:00+01:00"]) {
    assert.throws(() => applyCallResult(state(), { resultat: "A_RAPPELER", rappel }, NOW), { code: "RAPPEL_INVALIDE" }, rappel);
  }
  assert.equal(readProspection(company({ date_de_rappel: "2026-04-31", notes_next_activity_date: "2026-12-20T09:00:00Z" })).rappel, "2026-12-20T09:00:00.000Z");
  assert.equal(applyCallResult(state(), { resultat: "A_RAPPELER", rappel: "2028-02-29T10:00:00+01:00" }, NOW).rappel, "2028-02-29T09:00:00.000Z");
});

test("the missed-meeting marker comes back on re-read while qualification_source is not cleared", () => {
  // Documents the hand-off to the writer: toHubSpotProperties does not touch the local column.
  const record = { raw_data: { properties: { statut_prospection: "À relancer", nb_tentatives: "4" } }, qualification_source: "meeting_no_show" };
  const next = applyCallResult(readProspection(record), { resultat: "PAS_DE_REPONSE" }, NOW);
  assert.equal(next.rdvManque, false);
  const written = { raw_data: { properties: { ...record.raw_data.properties, ...toHubSpotProperties(next) } } };
  assert.equal(readProspection({ ...written, qualification_source: "meeting_no_show" }).rdvManque, true);
  assert.equal(readProspection({ ...written, qualification_source: null }).rdvManque, false);
  assert.equal(queueBucket(readProspection({ ...written, qualification_source: null }), NOW), "plus_tard");
});
