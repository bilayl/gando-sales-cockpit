import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The datetime-local fields work in the browser's time zone: the Cockpit is
// used from France.
process.env.TZ = "Europe/Paris";

// Load the real production modules, without adding an external test runner to
// Next.js. Node 22+ strips the TypeScript annotations; the edit form imports
// ./call-result-form and ./prospection (which the first one imports too), so
// the three go to a temporary folder.
const dir = mkdtempSync(join(tmpdir(), "prospection-edit-form-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const editSource = read("prospection-edit-form");
const formSource = read("call-result-form");
assert.ok(editSource.includes('from "./call-result-form"') && editSource.includes('from "./prospection"'), "the edit form module changed its imports: update this loader");
assert.ok(formSource.includes('from "./prospection"'), "the form module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "call-result-form.mjs"), formSource.replace('from "./prospection"', 'from "./prospection.mjs"'));
writeFileSync(
  join(dir, "prospection-edit-form.mjs"),
  editSource.replace('from "./call-result-form"', 'from "./call-result-form.mjs"').replace('from "./prospection"', 'from "./prospection.mjs"'),
);
const {
  PROSPECTION_EDIT_FIELDS,
  editValuesOf,
  chooseEditStatus,
  hasEditChanges,
  checkProspectionEdit,
  prospectionInfoLine,
} = await import(pathToFileURL(join(dir, "prospection-edit-form.mjs")).href);
const { PROSPECTION_STATUSES, DISCARD_REASONS, readProspection } = await import(pathToFileURL(join(dir, "prospection.mjs")).href);

// Thursday 17/12/2026, 11:00 in Paris.
const NOW = new Date("2026-12-17T10:00:00Z");

const company = (properties = {}, options) => readProspection({ id: "1", properties }, options);
const values = overrides => ({ statut: "À contacter", rappel: "", motif: "", note: "", ...overrides });
const check = (overrides, now = NOW) => checkProspectionEdit(values(overrides), now);

// ---------------------------------------------------------------------------
// What each status asks for
// ---------------------------------------------------------------------------

test("the tile knows the six statuses of the module, and only those", () => {
  assert.deepEqual(Object.keys(PROSPECTION_EDIT_FIELDS), [...PROSPECTION_STATUSES]);
  assert.equal(Object.keys(PROSPECTION_EDIT_FIELDS).length, 6);
});

test("a callback date is asked for Tentative, Contact établi and À relancer, a reason only for Écarté", () => {
  const asksDate = Object.entries(PROSPECTION_EDIT_FIELDS).filter(([, f]) => f.rappel).map(([s]) => s);
  const asksReason = Object.entries(PROSPECTION_EDIT_FIELDS).filter(([, f]) => f.motif).map(([s]) => s);
  assert.deepEqual(asksDate, ["Tentative", "Contact établi", "À relancer"]);
  assert.deepEqual(asksReason, ["Écarté"]);
});

// ---------------------------------------------------------------------------
// Checking and payload
// ---------------------------------------------------------------------------

test("each status without a field is saved with the status alone", () => {
  assert.deepEqual(check({ statut: "À contacter" }), { ok: true, payload: { statut: "À contacter" } });
  assert.deepEqual(check({ statut: "RDV posé" }), { ok: true, payload: { statut: "RDV posé" } });
});

test("the callback date is optional for the three statuses that take one: empty is sent as null, which clears it", () => {
  // The route keeps the current date when `rappel` is absent: an empty field has to say « clear it ».
  for (const statut of ["Tentative", "Contact établi", "À relancer"]) {
    assert.deepEqual(check({ statut }), { ok: true, payload: { statut, rappel: null } }, statut);
    assert.deepEqual(check({ statut, rappel: "  " }), { ok: true, payload: { statut, rappel: null } }, `${statut} (blanks)`);
  }
});

test("the date is never sent for a status that does not take one", () => {
  for (const [statut, extra] of [["À contacter", {}], ["RDV posé", {}], ["Écarté", { motif: "hors_cible" }]]) {
    const result = check({ statut, ...extra });
    assert.equal(result.ok, true, statut);
    assert.equal("rappel" in result.payload, false, statut);
  }
});

test("a future callback date is sent as an ISO instant", () => {
  const result = check({ statut: "À relancer", rappel: "2026-12-18T09:00" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.payload, { statut: "À relancer", rappel: "2026-12-18T08:00:00.000Z" });
});

test("a past, current or impossible callback date is refused with the message of the module, under the date field", () => {
  const past = check({ statut: "Tentative", rappel: "2026-12-16T09:00" });
  assert.deepEqual(past, { ok: false, field: "rappel", message: "La date de rappel doit être dans le futur." });
  const now = check({ statut: "Tentative", rappel: "2026-12-17T11:00" });
  assert.equal(now.ok, false);
  assert.equal(now.field, "rappel");
  const impossible = check({ statut: "Contact établi", rappel: "2026-02-31T09:00" });
  assert.equal(impossible.ok, false);
  assert.equal(impossible.field, "rappel");
  assert.equal(impossible.message, "La date de rappel n’est pas valide.");
});

test("a date typed for a status that does not take one is ignored, not sent", () => {
  assert.deepEqual(check({ statut: "RDV posé", rappel: "2026-12-18T09:00" }), { ok: true, payload: { statut: "RDV posé" } });
  assert.deepEqual(check({ statut: "Écarté", rappel: "2026-12-16T09:00", motif: "hors_cible" }), { ok: true, payload: { statut: "Écarté", motif: "hors_cible" } });
});

test("Écarté without a reason is refused, under the reason field", () => {
  assert.deepEqual(check({ statut: "Écarté" }), { ok: false, field: "motif", message: "Choisissez un motif pour écarter ce compte." });
  assert.deepEqual(check({ statut: "Écarté", motif: "   " }), { ok: false, field: "motif", message: "Choisissez un motif pour écarter ce compte." });
});

test("Écarté with a reason that is not in the list is refused", () => {
  assert.deepEqual(check({ statut: "Écarté", motif: "trop_cher" }), { ok: false, field: "motif", message: "Ce motif d’écart n’existe pas." });
});

test("Écarté accepts each of the seven reasons", () => {
  assert.equal(DISCARD_REASONS.length, 7);
  for (const motif of DISCARD_REASONS) {
    assert.deepEqual(check({ statut: "Écarté", motif }), { ok: true, payload: { statut: "Écarté", motif } }, motif);
  }
});

test("a reason typed for another status is not sent", () => {
  assert.deepEqual(check({ statut: "Tentative", motif: "hors_cible" }), { ok: true, payload: { statut: "Tentative", rappel: null } });
});

test("the note is trimmed and only sent when there is one", () => {
  assert.deepEqual(check({ statut: "RDV posé", note: "  Démo jeudi  " }).payload, { statut: "RDV posé", note: "Démo jeudi" });
  assert.deepEqual(check({ statut: "RDV posé", note: "   " }).payload, { statut: "RDV posé" });
});

test("no status chosen: nothing to send, no message", () => {
  assert.deepEqual(check({ statut: "" }), { ok: false, field: null, message: "" });
});

// ---------------------------------------------------------------------------
// Form values and « nothing changed »
// ---------------------------------------------------------------------------

test("the form starts from what the company has now", () => {
  const state = company({ statut_prospection: "À relancer", date_de_rappel: "2026-12-18T08:00:00.000Z" });
  assert.deepEqual(editValuesOf(state), { statut: "À relancer", rappel: "2026-12-18T09:00", motif: "", note: "" });
  const discarded = company({ statut_prospection: "Écarté", motif_ecart: "injoignable" });
  assert.deepEqual(editValuesOf(discarded), { statut: "Écarté", rappel: "", motif: "injoignable", note: "" });
});

test("an old status starts as its translation, and nothing is saved until something changes", () => {
  const state = company({ statut_prospection: "Ultérieur" });
  assert.equal(state.statut, "À relancer");
  const original = editValuesOf(state);
  assert.equal(original.statut, "À relancer");
  assert.equal(hasEditChanges(original, original), false);
  assert.equal(hasEditChanges({ ...original, note: "juste une note" }, original), false);
  assert.equal(hasEditChanges({ ...original, statut: "Tentative" }, original), true);
});

test("an old « Perdu » shows as Écarté with its reason and keeps it until edited", () => {
  const state = company({ statut_prospection: "Pas intéressé" });
  assert.equal(state.statut, "Écarté");
  assert.equal(state.motif, "pas_interesse");
  assert.equal(editValuesOf(state).motif, "pas_interesse");
});

test("changing the date or the reason of the current status counts as a change", () => {
  const original = editValuesOf(company({ statut_prospection: "Tentative", date_de_rappel: "2026-12-18T08:00:00.000Z" }));
  assert.equal(hasEditChanges({ ...original, rappel: "2026-12-19T09:00" }, original), true);
  assert.equal(hasEditChanges({ ...original, rappel: "" }, original), true);
  const discarded = editValuesOf(company({ statut_prospection: "Écarté", motif_ecart: "hors_cible" }));
  assert.equal(hasEditChanges({ ...discarded, motif: "autre" }, discarded), true);
});

test("no status chosen is never a change", () => {
  const original = editValuesOf(company({ statut_prospection: "Tentative" }));
  assert.equal(hasEditChanges({ ...original, statut: "" }, original), false);
});

test("choosing another status clears the date and the reason; choosing the current one brings them back", () => {
  const original = editValuesOf(company({ statut_prospection: "Tentative", date_de_rappel: "2026-12-18T08:00:00.000Z" }));
  const typed = { ...original, rappel: "2026-12-24T09:00", note: "a" };
  const other = chooseEditStatus(typed, "Écarté", original);
  assert.deepEqual(other, { statut: "Écarté", rappel: "", motif: "", note: "a" });
  const back = chooseEditStatus(other, "Tentative", original);
  assert.deepEqual(back, { statut: "Tentative", rappel: original.rappel, motif: "", note: "a" });
  assert.equal(chooseEditStatus(typed, "Tentative", original), typed);
});

// ---------------------------------------------------------------------------
// Line under the tile
// ---------------------------------------------------------------------------

test("the line under the tile shows the callback date, the reason of a discarded account and the attempts", () => {
  assert.equal(prospectionInfoLine(company({ statut_prospection: "Tentative", date_de_rappel: "2026-12-17T08:00:00.000Z", nb_tentatives: "2" })), "Rappel : 17/12 à 09:00 · 2 tentatives");
  assert.equal(prospectionInfoLine(company({ statut_prospection: "Écarté", motif_ecart: "hors_cible", nb_tentatives: "1" })), "Motif : Hors cible · 1 tentative");
  assert.equal(prospectionInfoLine(company({ statut_prospection: "Écarté", motif_ecart: "deja_equipe" })), "Motif : Déjà équipé");
});

test("the line under the tile is empty when there is nothing to say", () => {
  assert.equal(prospectionInfoLine(company({ statut_prospection: "À contacter" })), "");
  assert.equal(prospectionInfoLine(company({})), "");
  assert.equal(prospectionInfoLine(company({ statut_prospection: "Tentative", nb_tentatives: "0" })), "");
});

test("the reason is only shown for a discarded account", () => {
  assert.equal(prospectionInfoLine(company({ statut_prospection: "Tentative", motif_ecart: "hors_cible" })), "");
});

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

test("a client company keeps an editable status of its own: being a client changes the mention, not the status", () => {
  const client = company({ statut_prospection: "Tentative" }, { hasWonDeal: true });
  assert.equal(client.client, true);
  assert.equal(client.statut, "Tentative");
  assert.equal(company({ statut_prospection: "Tentative" }).client, false);
  assert.deepEqual(editValuesOf(client), editValuesOf(company({ statut_prospection: "Tentative" })));
});
