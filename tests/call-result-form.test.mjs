import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The window rules and the datetime-local fields work in the browser's time
// zone: the Cockpit is used from France.
process.env.TZ = "Europe/Paris";

// Load the real production modules, without adding an external test runner to
// Next.js. Node 22+ strips the TypeScript annotations; the form module imports
// ./prospection, so both go to a temporary folder.
const dir = mkdtempSync(join(tmpdir(), "call-result-form-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const formSource = read("call-result-form");
assert.ok(formSource.includes('from "./prospection"'), "the form module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "call-result-form.mjs"), formSource.replace('from "./prospection"', 'from "./prospection.mjs"'));
const {
  CALL_RESULT_FIELDS,
  emptyCallResultForm,
  chooseCallResult,
  checkCallResultForm,
  previewReminder,
  defaultReminderInput,
  reminderShortcuts,
  toLocalInputValue,
  localInputToIso,
  formatReminder,
  formatReminderWithDay,
  savedMessage,
  contactLabel,
  defaultContactId,
  isClosedForCalling,
} = await import(pathToFileURL(join(dir, "call-result-form.mjs")).href);
const { CALL_RESULTS, DISCARD_REASONS } = await import(pathToFileURL(join(dir, "prospection.mjs")).href);

// Thursday 17/12/2026, 11:00 in Paris. The next days: Friday 18, Saturday 19,
// Sunday 20, Monday 21.
const NOW = new Date("2026-12-17T10:00:00Z");
const FRIDAY = new Date("2026-12-18T10:00:00Z");

const company = (properties = {}) => ({ id: "1", properties });
const form = overrides => ({ ...emptyCallResultForm(), ...overrides });
const check = (overrides, record = company(), now = NOW) => checkCallResultForm(form(overrides), record, now);

// ---------------------------------------------------------------------------
// The six results and their fields
// ---------------------------------------------------------------------------

test("the window offers the six results, in the order of the mockup", () => {
  assert.deepEqual(CALL_RESULTS.map(item => item.label), [
    "RDV posé", "À rappeler", "Échange, à suivre", "Pas de réponse", "Mauvais contact", "Écarter",
  ]);
  assert.deepEqual(Object.keys(CALL_RESULT_FIELDS), CALL_RESULTS.map(item => item.value));
});

test("each result shows the fields of the ticket", () => {
  assert.deepEqual(CALL_RESULT_FIELDS.RDV_POSE, { rappel: null, rappelAutomatique: false, motif: false, contact: false });
  assert.equal(CALL_RESULT_FIELDS.A_RAPPELER.rappel, "required");
  assert.equal(CALL_RESULT_FIELDS.ECHANGE_A_SUIVRE.rappel, "optional");
  assert.equal(CALL_RESULT_FIELDS.PAS_DE_REPONSE.rappelAutomatique, true);
  assert.equal(CALL_RESULT_FIELDS.PAS_DE_REPONSE.rappel, null);
  assert.equal(CALL_RESULT_FIELDS.MAUVAIS_CONTACT.contact, true);
  assert.equal(CALL_RESULT_FIELDS.ECARTER.motif, true);
  const withReminder = Object.entries(CALL_RESULT_FIELDS).filter(([, f]) => f.rappel).map(([key]) => key);
  assert.deepEqual(withReminder, ["A_RAPPELER", "ECHANGE_A_SUIVRE"]);
});

// ---------------------------------------------------------------------------
// What blocks « Enregistrer »
// ---------------------------------------------------------------------------

test("no result chosen: nothing to save, no message", () => {
  assert.deepEqual(check({}), { ok: false, field: null, message: "" });
});

test("« À rappeler » without a date is refused, with a message for the date field", () => {
  const result = check({ resultat: "A_RAPPELER" });
  assert.equal(result.ok, false);
  assert.equal(result.field, "rappel");
  assert.equal(result.message, "Indiquez la date de rappel convenue.");
});

test("a callback date in the past is refused, for « À rappeler » and « Échange, à suivre »", () => {
  for (const resultat of ["A_RAPPELER", "ECHANGE_A_SUIVRE"]) {
    const result = check({ resultat, rappel: "2026-12-17T10:00" }); // 10:00 Paris, an hour ago
    assert.equal(result.ok, false, resultat);
    assert.equal(result.field, "rappel", resultat);
    assert.equal(result.message, "La date de rappel doit être dans le futur.", resultat);
  }
});

test("« Écarter » without a reason is refused; an unknown reason too", () => {
  const missing = check({ resultat: "ECARTER" });
  assert.deepEqual([missing.ok, missing.field, missing.message], [false, "motif", "Choisissez un motif pour écarter ce compte."]);
  const unknown = check({ resultat: "ECARTER", motif: "n_importe_quoi" });
  assert.deepEqual([unknown.ok, unknown.field], [false, "motif"]);
});

test("every reason of the epic is accepted", () => {
  assert.equal(DISCARD_REASONS.length, 7);
  for (const motif of DISCARD_REASONS) {
    const result = check({ resultat: "ECARTER", motif });
    assert.equal(result.ok, true, motif);
    assert.equal(result.payload.motif, motif);
  }
});

test("results without a required field can be saved as soon as they are chosen", () => {
  for (const resultat of ["RDV_POSE", "ECHANGE_A_SUIVRE", "PAS_DE_REPONSE", "MAUVAIS_CONTACT"]) {
    assert.equal(check({ resultat }).ok, true, resultat);
  }
});

// ---------------------------------------------------------------------------
// What is sent to the route
// ---------------------------------------------------------------------------

test("« À rappeler »: the date goes out as an instant, with the trimmed note", () => {
  const result = check({ resultat: "A_RAPPELER", rappel: "2026-12-22T09:00", note: "  Rappeler le 22 au matin  " });
  assert.deepEqual(result, {
    ok: true,
    payload: { resultat: "A_RAPPELER", rappel: "2026-12-22T08:00:00.000Z", note: "Rappeler le 22 au matin" },
  });
});

test("« Échange, à suivre »: an emptied date is not sent, the server uses J+3", () => {
  const result = check({ resultat: "ECHANGE_A_SUIVRE", rappel: "" });
  assert.deepEqual(result, { ok: true, payload: { resultat: "ECHANGE_A_SUIVRE" } });
});

test("« Pas de réponse » and « RDV posé » never send a date, reason or contact", () => {
  const stray = { rappel: "2026-12-22T09:00", motif: "hors_cible", contactId: "42" };
  assert.deepEqual(check({ resultat: "PAS_DE_REPONSE", ...stray }).payload, { resultat: "PAS_DE_REPONSE" });
  assert.deepEqual(check({ resultat: "RDV_POSE", note: "Démo jeudi", ...stray }).payload, { resultat: "RDV_POSE", note: "Démo jeudi" });
});

test("the contact goes out for « Mauvais contact » only, and only when chosen", () => {
  assert.deepEqual(check({ resultat: "MAUVAIS_CONTACT", contactId: "42" }).payload, { resultat: "MAUVAIS_CONTACT", contactId: "42" });
  assert.deepEqual(check({ resultat: "MAUVAIS_CONTACT", contactId: "" }).payload, { resultat: "MAUVAIS_CONTACT" });
  assert.equal("contactId" in check({ resultat: "ECARTER", motif: "hors_cible", contactId: "42" }).payload, false);
});

test("an empty or blank note is not sent", () => {
  assert.equal("note" in check({ resultat: "RDV_POSE", note: "   " }).payload, false);
});

// ---------------------------------------------------------------------------
// Callback dates
// ---------------------------------------------------------------------------

test("« Pas de réponse »: the line shows the next business day at 09:00", () => {
  assert.equal(formatReminderWithDay(previewReminder(company(), "PAS_DE_REPONSE", NOW)), "vendredi 18/12 à 09:00");
  // Friday gives Monday.
  assert.equal(formatReminderWithDay(previewReminder(company(), "PAS_DE_REPONSE", FRIDAY)), "lundi 21/12 à 09:00");
});

test("« Pas de réponse »: the fifth unanswered call shows the one-month pause", () => {
  const fifth = company({ statut_prospection: "Tentative", nb_tentatives: "4" });
  assert.equal(formatReminder(previewReminder(fifth, "PAS_DE_REPONSE", NOW)), "18/01 à 09:00");
});

test("« Échange, à suivre » starts on J+3 at 09:00, moved to Monday over a weekend", () => {
  // 17/12 + 3 days is Sunday 20/12.
  assert.equal(defaultReminderInput(company(), NOW), "2026-12-21T09:00");
  assert.equal(defaultReminderInput(company(), FRIDAY), "2026-12-21T09:00");
  assert.equal(defaultReminderInput(company(), new Date("2026-12-14T10:00:00Z")), "2026-12-17T09:00");
});

test("choosing a result sets or clears the date; the note stays", () => {
  const echange = chooseCallResult(form({ note: "Bon échange" }), "ECHANGE_A_SUIVRE", company(), NOW);
  assert.equal(echange.resultat, "ECHANGE_A_SUIVRE");
  assert.equal(echange.rappel, "2026-12-21T09:00");
  const rappeler = chooseCallResult(echange, "A_RAPPELER", company(), NOW);
  assert.equal(rappeler.rappel, "", "« À rappeler » must start empty");
  assert.equal(rappeler.note, "Bon échange");
  const again = chooseCallResult(rappeler, "A_RAPPELER", company(), NOW);
  assert.equal(again, rappeler, "choosing the same result again changes nothing");
  const typed = { ...rappeler, rappel: "2026-12-22T09:00" };
  assert.equal(chooseCallResult(typed, "A_RAPPELER", company(), NOW).rappel, "2026-12-22T09:00");
});

test("the shortcuts are +2 h, tomorrow 09:00 and J+3 09:00", () => {
  const [plusTwo, tomorrow, inThree] = reminderShortcuts(NOW);
  assert.deepEqual([plusTwo.label, tomorrow.label, inThree.label], ["+2 h", "Demain 09:00", "J+3 09:00"]);
  assert.equal(plusTwo.value, "2026-12-17T13:00");
  assert.equal(tomorrow.value, "2026-12-18T09:00");
  assert.equal(inThree.value, "2026-12-20T09:00");
});

test("every shortcut is a valid future date for « À rappeler »", () => {
  for (const shortcut of reminderShortcuts(NOW)) {
    assert.equal(check({ resultat: "A_RAPPELER", rappel: shortcut.value }).ok, true, shortcut.label);
  }
});

test("datetime-local values: round trip, and impossible dates are refused", () => {
  assert.equal(toLocalInputValue(new Date("2026-12-22T08:00:00Z")), "2026-12-22T09:00");
  assert.equal(localInputToIso("2026-12-22T09:00"), "2026-12-22T08:00:00.000Z");
  assert.equal(localInputToIso("2026-07-22T09:00"), "2026-07-22T07:00:00.000Z", "summer time");
  for (const bad of ["", "   ", "22/12/2026", "2026-13-01T10:00", "2026-11-31T10:00", "2026-12-22T25:00", "2026-12-22"]) {
    assert.equal(localInputToIso(bad), null, JSON.stringify(bad));
  }
});

test("display: « 17/12 à 09:00 », in Paris time", () => {
  assert.equal(formatReminder("2026-12-17T08:00:00.000Z"), "17/12 à 09:00");
  assert.equal(formatReminder("2026-07-17T07:00:00.000Z"), "17/07 à 09:00");
  assert.equal(formatReminder(null), "");
  assert.equal(formatReminder("not a date"), "");
  assert.equal(savedMessage("Pas de réponse", "2026-12-17T08:00:00.000Z"), "Enregistré : Pas de réponse, rappel le 17/12 à 09:00");
  assert.equal(savedMessage("RDV posé", null), "Enregistré : RDV posé");
});

// ---------------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------------

const yann = { id: "11", properties: { firstname: "Yann", lastname: "Le Goff", mobilephone: "06 55 55 01 58" } };
const gwen = { id: "12", properties: { firstname: "Gwenaëlle", lastname: "Riou", phone: "+33 2 40 55 01 36" } };
const anonymous = { id: 13, properties: { email: "agence@breizh-camper.bzh" } };

test("contact label: name, else email, else phone, else id", () => {
  assert.equal(contactLabel(yann), "Yann Le Goff");
  assert.equal(contactLabel(anonymous), "agence@breizh-camper.bzh");
  assert.equal(contactLabel({ id: 7, properties: { phone: "0102030405" } }), "0102030405");
  assert.equal(contactLabel({ id: 9, properties: {} }), "Contact 9");
  assert.equal(contactLabel({ id: 9 }), "Contact 9");
});

test("contact preselected: the only one, the called one, the dialled one, else none", () => {
  assert.equal(defaultContactId([], "11", "0655550158"), "", "no contact: no field");
  assert.equal(defaultContactId([gwen]), "12", "a single contact is chosen for the user");
  assert.equal(defaultContactId([yann, gwen], "12"), "12", "the contact of the task");
  assert.equal(defaultContactId([yann, gwen], "99"), "", "a task contact that is not on the company");
  assert.equal(defaultContactId([yann, gwen], null, "+33 6 55 55 01 58"), "11", "matched on the dialled number, whatever the prefix");
  assert.equal(defaultContactId([yann, gwen], null, "+33 2 40 55 01 36"), "12");
  assert.equal(defaultContactId([yann, gwen], null, null), "", "no way to tell: the user chooses");
  assert.equal(defaultContactId([yann, gwen], null, "123"), "", "too short to match");
});

// ---------------------------------------------------------------------------
// Call queue
// ---------------------------------------------------------------------------

test("« RDV posé » and « Écarté » accounts leave the call queue", () => {
  for (const statut_prospection of ["RDV posé", "Écarté", "Pas intéressé", "Perdu", "Démo prévue", "Opportunité"]) {
    assert.equal(isClosedForCalling(company({ statut_prospection }), NOW), true, statut_prospection);
  }
});

test("other accounts stay in the queue, whatever their callback date", () => {
  assert.equal(isClosedForCalling(company(), NOW), false);
  for (const statut_prospection of ["À contacter", "Tentative", "Contact établi", "À relancer"]) {
    assert.equal(isClosedForCalling(company({ statut_prospection, date_de_rappel: "2027-01-05T08:00:00Z" }), NOW), false, statut_prospection);
  }
  assert.equal(isClosedForCalling(null, NOW), false);
});
