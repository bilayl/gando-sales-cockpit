import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The window works in Paris time whatever the time zone of the browser: run the
// tests from the other side of the world to prove it.
process.env.TZ = "Asia/Tokyo";

// Load the real production modules, without adding an external test runner to
// Next.js. Node 22+ strips the TypeScript annotations; the meeting module
// imports ./call-result-form, which imports ./prospection.
const dir = mkdtempSync(join(tmpdir(), "meeting-booked-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const meetingSource = read("meeting-booked");
const formSource = read("call-result-form");
assert.ok(meetingSource.includes('from "./call-result-form"'), "the meeting module no longer imports ./call-result-form: update this loader");
assert.ok(formSource.includes('from "./prospection"'), "the form module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "call-result-form.mjs"), formSource.replace('from "./prospection"', 'from "./prospection.mjs"'));
writeFileSync(join(dir, "meeting-booked.mjs"), meetingSource.replace('from "./call-result-form"', 'from "./call-result-form.mjs"'));
const {
  parisToday,
  parisInputToIso,
  formatDateInput,
  meetingContactLabel,
  defaultMeetingContactId,
  emptyMeetingForm,
  meetingStatusNote,
  checkMeetingForm,
  readPipeline,
  readPipelineList,
  readDealOutcome,
  bookMeeting,
  meetingConfirmation,
  MeetingStepError,
  NO_CONTACT_MESSAGE,
  STATUS_AFTER_DEAL_MESSAGE,
  statusAfterDealMessage,
  MAX_STATUS_NOTE_LENGTH,
  NOTE_TOO_LONG_MESSAGE,
  meetingNoteMaxLength,
} = await import(pathToFileURL(join(dir, "meeting-booked.mjs")).href);

const YANN = { id: "11", properties: { firstname: "Yann", lastname: "Le Goff", jobtitle: "Gérant", mobilephone: "+33 6 55 55 01 58" } };
const GWEN = { id: "12", properties: { firstname: "Gwenaëlle", lastname: "Riou", jobtitle: "Responsable d’agence", phone: "02 99 00 11 22" } };
const NO_TITLE = { id: "13", properties: { firstname: "Paul", lastname: "Martin" } };
const EMAIL_ONLY = { id: "14", properties: { email: "contact@loueur.fr" } };

// 17 December 2026, 10:00 in Paris (09:00 UTC, winter time).
const NOW = new Date("2026-12-17T09:00:00Z");
const SEGMENT_CONTEXT = { contacts: [YANN, GWEN], pipelineChoice: false, pipelines: null };
const valid = (over = {}) => ({ ...emptyMeetingForm(), date: "2026-12-17", time: "14:00", contactId: "11", ...over });

// ---------------------------------------------------------------------------
// Paris date and time
// ---------------------------------------------------------------------------

test("an hour typed in the form is the hour in Paris, winter and summer", () => {
  assert.equal(parisInputToIso("2026-12-17", "14:00"), "2026-12-17T13:00:00.000Z");
  assert.equal(parisInputToIso("2026-07-14", "14:00"), "2026-07-14T12:00:00.000Z");
});

test("the hour skipped by the change to summer time does not exist", () => {
  assert.equal(parisInputToIso("2027-03-28", "02:30"), null);
  assert.equal(parisInputToIso("2027-03-28", "03:30"), "2027-03-28T01:30:00.000Z");
});

test("the hour repeated by the change to winter time is read as its first occurrence", () => {
  assert.equal(parisInputToIso("2026-10-25", "02:30"), "2026-10-25T00:30:00.000Z");
});

test("an impossible or incomplete date gives no instant", () => {
  for (const [date, time] of [["2026-11-31", "10:00"], ["2026-13-01", "10:00"], ["", "10:00"], ["2026-12-17", ""], ["17/12/2026", "10:00"], ["2026-12-17", "25:00"], ["2026-12-17", "10:60"], ["2026-12-17", "9:00"]]) {
    assert.equal(parisInputToIso(date, time), null, `${date} ${time}`);
  }
});

test("today is the day in Paris, not the day in the browser", () => {
  // 23:30 UTC on the 17th is already 00:30 on the 18th in Paris (and 08:30 on the 18th in Tokyo).
  assert.equal(parisToday(new Date("2026-12-17T23:30:00Z")), "2026-12-18");
  assert.equal(parisToday(new Date("2026-12-17T22:30:00Z")), "2026-12-17");
  assert.equal(parisToday(new Date("2026-07-14T21:59:00Z")), "2026-07-14");
  assert.equal(parisToday(new Date("2026-07-14T22:00:00Z")), "2026-07-15");
});

test("the date is shown the French way", () => {
  assert.equal(formatDateInput("2026-12-17"), "17/12/2026");
  assert.equal(formatDateInput(""), "");
  assert.equal(formatDateInput("17/12/2026"), "");
});

// ---------------------------------------------------------------------------
// Contacts and note
// ---------------------------------------------------------------------------

test("a contact reads « Prénom Nom · Fonction », the name alone without a job title", () => {
  assert.equal(meetingContactLabel(YANN), "Yann Le Goff · Gérant");
  assert.equal(meetingContactLabel(GWEN), "Gwenaëlle Riou · Responsable d’agence");
  assert.equal(meetingContactLabel(NO_TITLE), "Paul Martin");
  assert.equal(meetingContactLabel(EMAIL_ONLY), "contact@loueur.fr");
});

test("the contact called is preselected, else the first one", () => {
  assert.equal(defaultMeetingContactId([YANN, GWEN], "12"), "12");
  assert.equal(defaultMeetingContactId([YANN, GWEN], null, "+33 2 99 00 11 22"), "12");
  assert.equal(defaultMeetingContactId([YANN, GWEN], "999"), "11");
  assert.equal(defaultMeetingContactId([YANN, GWEN]), "11");
  assert.equal(defaultMeetingContactId([GWEN]), "12");
  assert.equal(defaultMeetingContactId([]), "");
});

test("the note of the call result starts with the date, the hour and the contact", () => {
  assert.equal(meetingStatusNote("2026-12-17", "14:00", YANN, ""), "RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant).");
  assert.equal(meetingStatusNote("2026-12-17", "14:00", YANN, "  Veut voir la démo  "), "RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant). Veut voir la démo");
  assert.equal(meetingStatusNote("2026-12-17", "09:30", NO_TITLE, ""), "RDV le 17/12/2026 à 09:30 avec Paul Martin.");
});

test("the note typed in the end-of-call window is kept in the new form", () => {
  assert.equal(emptyMeetingForm("à rappeler avant").note, "à rappeler avant");
  assert.equal(emptyMeetingForm().note, "");
});

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

test("a complete form builds the instant, the contact and the note", () => {
  const check = checkMeetingForm(valid({ note: "Démo" }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, true);
  assert.equal(check.startAt, "2026-12-17T13:00:00.000Z");
  assert.equal(check.contact.id, "11");
  assert.equal(check.pipeline, null);
  assert.equal(check.statusNote, "RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant). Démo");
});

test("date and hour are required: nothing is said under a field that is only empty", () => {
  const check = checkMeetingForm(valid({ date: "", time: "" }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, false);
  assert.equal(check.errors.date.waiting, true);
  assert.equal(check.errors.time.waiting, true);
});

test("a past date is refused under the date, and the hour is not judged", () => {
  const check = checkMeetingForm(valid({ date: "2026-12-16" }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, false);
  assert.equal(check.errors.date.message, "La date ne peut pas être dans le passé.");
  assert.equal(check.errors.date.waiting, false);
  assert.equal(check.errors.time, undefined);
});

test("today, a past hour is refused under the hour", () => {
  const check = checkMeetingForm(valid({ time: "09:59" }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, false);
  assert.equal(check.errors.time.message, "L’heure ne peut pas être dans le passé.");
  assert.equal(check.errors.date, undefined);
});

test("today, the current minute and later are accepted", () => {
  assert.equal(checkMeetingForm(valid({ time: "10:00" }), SEGMENT_CONTEXT, new Date("2026-12-17T09:00:42Z")).ok, true);
  assert.equal(checkMeetingForm(valid({ time: "10:01" }), SEGMENT_CONTEXT, NOW).ok, true);
  assert.equal(checkMeetingForm(valid({ time: "09:59" }), SEGMENT_CONTEXT, new Date("2026-12-17T09:00:42Z")).ok, false);
});

test("an early hour is accepted on a later day", () => {
  assert.equal(checkMeetingForm(valid({ date: "2026-12-18", time: "08:00" }), SEGMENT_CONTEXT, NOW).ok, true);
});

test("past is judged in Paris: just after midnight there, yesterday is already past", () => {
  const justAfterMidnight = new Date("2026-12-17T23:30:00Z"); // 00:30 on the 18th in Paris
  assert.equal(checkMeetingForm(valid({ date: "2026-12-17", time: "23:45" }), SEGMENT_CONTEXT, justAfterMidnight).errors.date.message, "La date ne peut pas être dans le passé.");
  assert.equal(checkMeetingForm(valid({ date: "2026-12-18", time: "09:00" }), SEGMENT_CONTEXT, justAfterMidnight).ok, true);
});

test("an impossible date or hour is refused, a skipped summer-time hour too", () => {
  assert.equal(checkMeetingForm(valid({ date: "2026-11-31" }), SEGMENT_CONTEXT, NOW).errors.date.message, "Cette date n’est pas valide.");
  assert.equal(checkMeetingForm(valid({ time: "25:00" }), SEGMENT_CONTEXT, NOW).errors.time.message, "Cette heure n’est pas valide.");
  assert.match(checkMeetingForm(valid({ date: "2027-03-28", time: "02:30" }), SEGMENT_CONTEXT, NOW).errors.time.message, /n’existe pas/);
});

test("a company without contact blocks the form with its message", () => {
  const check = checkMeetingForm(valid({ contactId: "" }), { ...SEGMENT_CONTEXT, contacts: [] }, NOW);
  assert.equal(check.ok, false);
  assert.equal(check.errors.contact.message, NO_CONTACT_MESSAGE);
  assert.equal(NO_CONTACT_MESSAGE, "Ajoutez un contact à l’entreprise avant de poser le rendez-vous.");
});

test("contacts still loading, or a contact that is not one of the company, block the form", () => {
  assert.equal(checkMeetingForm(valid(), { ...SEGMENT_CONTEXT, contacts: null }, NOW).ok, false);
  assert.equal(checkMeetingForm(valid({ contactId: "999" }), SEGMENT_CONTEXT, NOW).ok, false);
  assert.equal(checkMeetingForm(valid({ contactId: "" }), SEGMENT_CONTEXT, NOW).errors.contact.waiting, true);
});

test("on « Toutes les entreprises » a pipeline must be chosen, and it comes back with the check", () => {
  const context = { contacts: [YANN], pipelineChoice: true, pipelines: [{ id: "p1", name: "Loueurs Ouest" }, { id: "p2", name: "Loueurs Est" }] };
  assert.equal(checkMeetingForm(valid(), context, NOW).ok, false);
  assert.equal(checkMeetingForm(valid(), context, NOW).errors.pipeline.waiting, true);
  assert.equal(checkMeetingForm(valid({ pipelineId: "nope" }), context, NOW).ok, false);
  const ok = checkMeetingForm(valid({ pipelineId: "p2" }), context, NOW);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.pipeline, { id: "p2", name: "Loueurs Est" });
  // Pipelines still loading: blocked too.
  assert.equal(checkMeetingForm(valid({ pipelineId: "p1" }), { ...context, pipelines: null }, NOW).ok, false);
});

test("on a segment no pipeline is asked for", () => {
  assert.equal(checkMeetingForm(valid(), SEGMENT_CONTEXT, NOW).ok, true);
});

// ---------------------------------------------------------------------------
// What the routes answer
// ---------------------------------------------------------------------------

// The real answers of the routes (TR-3 and TR-4, on main).
const STAGES = [{ key: "rdv_pose", label: "RDV posé", kind: "open" }, { key: "perdu", label: "Perdu", kind: "lost" }];

test("the pipeline of a segment is read from the answer of the TR-3 route", () => {
  assert.deepEqual(readPipeline({ pipeline: { id: "f44a2fd1-c1a5", name: "Loueurs Ouest", stages: STAGES } }), { id: "f44a2fd1-c1a5", name: "Loueurs Ouest" });
  assert.deepEqual(readPipeline({ pipeline: { id: "p1" } }), { id: "p1", name: "" });
});

test("any other shape is not a pipeline: the variants once guessed are gone", () => {
  assert.equal(readPipeline({ pipelineId: "p1", pipelineName: "Loueurs Ouest" }), null);
  assert.equal(readPipeline({ id: 12, label: "Loueurs Ouest" }), null);
  assert.equal(readPipeline({ pipeline: { name: "no id" } }), null);
  assert.equal(readPipeline({ ok: true }), null);
  assert.equal(readPipeline(null), null);
  assert.equal(readPipeline("nope"), null);
});

test("the list of pipelines is the « gando » list of the TR-4 route, never the HubSpot pipelines", () => {
  const body = {
    gando: [
      { ref: "p1", kind: "gando", id: "p1", name: "Loueurs Ouest", stages: STAGES },
      { ref: "p2", kind: "gando", id: "p2", name: "Loueurs Est", stages: STAGES },
    ],
    hubspot: [{ ref: "hubspot:3954327765", kind: "hubspot", id: "3954327765", name: "Cible prio", stages: [{ key: "1", label: "A" }] }],
  };
  assert.deepEqual(readPipelineList(body), [{ id: "p1", name: "Loueurs Ouest" }, { id: "p2", name: "Loueurs Est" }]);
  assert.deepEqual(readPipelineList({ gando: [], hubspot: body.hubspot }), []);
});

test("a list that is not the TR-4 shape gives no pipeline", () => {
  assert.deepEqual(readPipelineList([{ id: "p1", name: "Loueurs Ouest" }]), []);
  assert.deepEqual(readPipelineList({ pipelines: [{ id: "p1", name: "Loueurs Ouest" }] }), []);
  assert.deepEqual(readPipelineList({ results: [{ id: "p1", name: "Loueurs Ouest" }] }), []);
  assert.deepEqual(readPipelineList({ gando: [{ name: "no id" }, null, "x"] }), []);
  assert.deepEqual(readPipelineList({ gando: "x" }), []);
  assert.deepEqual(readPipelineList(null), []);
  assert.deepEqual(readPipelineList({ error: "x" }), []);
});

test("a deal is created or already there, read from the flag of the TR-4 route", () => {
  assert.deepEqual(readDealOutcome({ deal: { id: "556437775549" }, created: true }), { created: true, dealId: "556437775549" });
  assert.deepEqual(readDealOutcome({ deal: { id: "556437775549" }, created: false }), { created: false, dealId: "556437775549" });
  assert.equal(readDealOutcome({ deal: { id: 5 }, created: true }).dealId, "5");
});

test("an answer without the flag or without the deal is refused, never guessed from the HTTP code", () => {
  for (const body of [{}, null, "x", { deal: { id: "d1" } }, { created: true }, { created: "true", deal: { id: "d1" } }, { created: true, deal: {} }, { existing: true, deal: { id: "d1" } }, { status: "created", deal: { id: "d1" } }, { created: true, dealId: "d1" }]) {
    assert.throws(() => readDealOutcome(body), /Réponse inattendue de la création de la transaction/, JSON.stringify(body));
  }
});

// ---------------------------------------------------------------------------
// The chain of calls
// ---------------------------------------------------------------------------

// A fake of the three routes that records the calls in order.
function fakeApi({ pipeline = { id: "p1", name: "Loueurs Ouest" }, deal = { created: true, dealId: "d1" }, failures = {} } = {}) {
  const calls = [];
  return {
    calls,
    api: {
      async ensureSegmentPipeline(listId, name) {
        calls.push(["pipeline", listId, name]);
        if (failures.pipeline) throw new Error(failures.pipeline);
        return pipeline;
      },
      async createDeal(input) {
        calls.push(["deal", input]);
        if (failures.deal) throw new Error(failures.deal);
        return deal;
      },
      async saveStatus(companyId, payload) {
        calls.push(["status", companyId, payload]);
        if (failures.status) throw new Error(failures.status);
        return {};
      },
    },
  };
}

const SEGMENT_BOOKING = {
  companyId: "c1",
  contactId: "11",
  startAt: "2026-12-17T13:00:00.000Z",
  statusNote: "RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant).",
  pipeline: { kind: "segment", listId: "151", name: "Loueurs Ouest · Bilayl" },
};

test("the meeting is booked in order: pipeline of the segment, deal, call result", async () => {
  const { api, calls } = fakeApi();
  const result = await bookMeeting(SEGMENT_BOOKING, api);
  assert.deepEqual(calls, [
    ["pipeline", "151", "Loueurs Ouest · Bilayl"],
    ["deal", { companyId: "c1", contactId: "11", pipelineId: "p1", startAt: "2026-12-17T13:00:00.000Z" }],
    ["status", "c1", { resultat: "RDV_POSE", contactId: "11", note: "RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant)." }],
  ]);
  assert.deepEqual(result, { created: true, pipelineName: "Loueurs Ouest", dealId: "d1" });
});

test("the pipeline of a segment is asked once, then remembered", async () => {
  const { api, calls } = fakeApi();
  const cache = new Map();
  await bookMeeting(SEGMENT_BOOKING, api, cache);
  await bookMeeting({ ...SEGMENT_BOOKING, companyId: "c2" }, api, cache);
  assert.equal(calls.filter(call => call[0] === "pipeline").length, 1);
  assert.equal(calls.filter(call => call[0] === "deal").length, 2);
  assert.equal(calls.filter(call => call[0] === "deal")[1][1].pipelineId, "p1");
});

test("the pipeline of the segment is asked with the name of the segment: the route refuses a call without a name", async () => {
  const { api, calls } = fakeApi();
  await bookMeeting(SEGMENT_BOOKING, api);
  assert.deepEqual(calls[0], ["pipeline", "151", "Loueurs Ouest · Bilayl"]);
  // A segment whose name is not known sends an empty name, never `undefined`.
  const unnamed = fakeApi();
  await bookMeeting({ ...SEGMENT_BOOKING, pipeline: { kind: "segment", listId: "151" } }, unnamed.api);
  assert.deepEqual(unnamed.calls[0], ["pipeline", "151", ""]);
});

test("a pipeline without a name takes the name of the segment", async () => {
  const { api } = fakeApi({ pipeline: { id: "p1", name: "" } });
  const result = await bookMeeting(SEGMENT_BOOKING, api);
  assert.equal(result.pipelineName, "Loueurs Ouest · Bilayl");
});

test("a pipeline chosen in the window skips the pipeline of the segment", async () => {
  const { api, calls } = fakeApi();
  const result = await bookMeeting({ ...SEGMENT_BOOKING, pipeline: { kind: "chosen", id: "p7", name: "Loueurs Est" } }, api);
  assert.deepEqual(calls.map(call => call[0]), ["deal", "status"]);
  assert.equal(calls[0][1].pipelineId, "p7");
  assert.equal(result.pipelineName, "Loueurs Est");
});

test("if the deal fails nothing else is written, and the message is the route's", async () => {
  const { api, calls } = fakeApi({ failures: { deal: "HubSpot indisponible" } });
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, api), error => {
    assert.ok(error instanceof MeetingStepError);
    assert.equal(error.step, "deal");
    assert.equal(error.message, "HubSpot indisponible");
    assert.equal(error.deal, null);
    return true;
  });
  assert.deepEqual(calls.map(call => call[0]), ["pipeline", "deal"]);
});

test("if the pipeline of the segment fails there is no deal", async () => {
  const { api, calls } = fakeApi({ failures: { pipeline: "Segment introuvable" } });
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, api), error => error instanceof MeetingStepError && error.step === "pipeline" && error.message === "Segment introuvable");
  assert.deepEqual(calls.map(call => call[0]), ["pipeline"]);
});

test("a failed pipeline is not remembered: the next try asks again", async () => {
  const cache = new Map();
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, fakeApi({ failures: { pipeline: "x" } }).api, cache));
  assert.equal(cache.size, 0);
});

test("a deal created but a call result not saved says so, and keeps the deal", async () => {
  const { api, calls } = fakeApi({ failures: { status: "boom" } });
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, api), error => {
    assert.ok(error instanceof MeetingStepError);
    assert.equal(error.step, "status");
    assert.ok(error.message.startsWith(STATUS_AFTER_DEAL_MESSAGE), "the usual text is kept");
    assert.equal(STATUS_AFTER_DEAL_MESSAGE, "Transaction créée, mais le résultat de l’appel n’est pas enregistré. Réessayez.");
    assert.equal(error.message, `${STATUS_AFTER_DEAL_MESSAGE} boom.`, "the message of the route follows");
    assert.equal(error.deal.created, true);
    return true;
  });
  assert.deepEqual(calls.map(call => call[0]), ["pipeline", "deal", "status"]);
});

test("the message of the status route is added to the usual text, whatever the cause", () => {
  assert.equal(statusAfterDealMessage(new Error("Votre session a expiré.")), `${STATUS_AFTER_DEAL_MESSAGE} Votre session a expiré.`);
  // A sentence without a final point gets one; an existing ending is not doubled.
  assert.equal(statusAfterDealMessage(new Error("La note est trop longue")), `${STATUS_AFTER_DEAL_MESSAGE} La note est trop longue.`);
  for (const ending of ["!", "?", "…"]) {
    assert.equal(statusAfterDealMessage(new Error(`Refusé${ending}`)), `${STATUS_AFTER_DEAL_MESSAGE} Refusé${ending}`);
  }
  assert.equal(statusAfterDealMessage(new Error("  Connexion impossible. Vérifiez votre réseau.  ")), `${STATUS_AFTER_DEAL_MESSAGE} Connexion impossible. Vérifiez votre réseau.`);
});

test("without a message from the route the usual text stays alone", () => {
  assert.equal(statusAfterDealMessage(new Error("")), STATUS_AFTER_DEAL_MESSAGE);
  assert.equal(statusAfterDealMessage(new Error("   ")), STATUS_AFTER_DEAL_MESSAGE);
  assert.equal(statusAfterDealMessage("texte"), STATUS_AFTER_DEAL_MESSAGE);
  assert.equal(statusAfterDealMessage(undefined), STATUS_AFTER_DEAL_MESSAGE);
  assert.equal(statusAfterDealMessage(null), STATUS_AFTER_DEAL_MESSAGE);
});

test("a call result refused after the deal gives the reason, and the deal is still reported", async () => {
  const { api } = fakeApi({ failures: { status: "Votre session a expiré." } });
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, api), error => {
    assert.ok(error instanceof MeetingStepError);
    assert.equal(error.step, "status");
    assert.equal(error.message, `${STATUS_AFTER_DEAL_MESSAGE} Votre session a expiré.`);
    assert.equal(error.deal.dealId, "d1");
    return true;
  });
});

test("the retry asks the deal route again, which answers with the deal that exists", async () => {
  const cache = new Map();
  await assert.rejects(bookMeeting(SEGMENT_BOOKING, fakeApi({ failures: { status: "boom" } }).api, cache));
  // Second try: the route answers « already there », the result is saved.
  const { api, calls } = fakeApi({ deal: { created: false, dealId: "d1" } });
  const result = await bookMeeting(SEGMENT_BOOKING, api, cache);
  assert.deepEqual(calls.map(call => call[0]), ["deal", "status"]);
  assert.equal(result.created, false);
});

// ---------------------------------------------------------------------------
// Confirmation messages
// ---------------------------------------------------------------------------

test("the confirmation names the pipeline for a new deal, the company for an existing one", () => {
  assert.equal(meetingConfirmation({ created: true, pipelineName: "Loueurs Ouest" }, "Atlantic Location"), "Transaction créée dans Loueurs Ouest. Réservez le créneau dans Brevo.");
  assert.equal(meetingConfirmation({ created: true, pipelineName: "" }, "Atlantic Location"), "Transaction créée. Réservez le créneau dans Brevo.");
  assert.equal(meetingConfirmation({ created: false, pipelineName: "Loueurs Ouest" }, "Atlantic Location"), "Rendez-vous rattaché à la transaction ouverte de Atlantic Location.");
  assert.equal(meetingConfirmation({ created: false, pipelineName: "" }, ""), "Rendez-vous rattaché à la transaction ouverte de l’entreprise.");
});

// ---------------------------------------------------------------------------
// The note and the limit of the call result route
// ---------------------------------------------------------------------------

test("the limit of the note is the one of the status route", () => {
  const source = readFileSync(new URL("../lib/crm/status-change.ts", import.meta.url), "utf8");
  const match = source.match(/const MAX_NOTE_LENGTH = (\d+);/);
  assert.ok(match, "MAX_NOTE_LENGTH is no longer in lib/crm/status-change.ts: update this test");
  assert.equal(MAX_STATUS_NOTE_LENGTH, Number(match[1]));
});

test("the room left to the note is the limit minus the « RDV le … » prefix and its space", () => {
  const prefix = meetingStatusNote("2026-12-17", "14:00", YANN, "");
  assert.equal(meetingNoteMaxLength(YANN), MAX_STATUS_NOTE_LENGTH - prefix.length - 1);
  // The prefix grows with the contact and its job title; without a contact it is shorter.
  assert.ok(meetingNoteMaxLength(GWEN) < meetingNoteMaxLength(NO_TITLE));
  assert.ok(meetingNoteMaxLength(null) > meetingNoteMaxLength(NO_TITLE));
  assert.equal(meetingNoteMaxLength(null), MAX_STATUS_NOTE_LENGTH - "RDV le 17/12/2026 à 14:00.".length - 1);
});

test("a note filling all the room left is accepted and the whole note fits the route", () => {
  const room = meetingNoteMaxLength(YANN);
  const check = checkMeetingForm(valid({ note: "a".repeat(room) }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, true);
  assert.equal(check.statusNote.length, MAX_STATUS_NOTE_LENGTH);
});

test("one character more than the room left is refused, with a message under the note", () => {
  const room = meetingNoteMaxLength(YANN);
  const check = checkMeetingForm(valid({ note: "a".repeat(room + 1) }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, false);
  assert.deepEqual(check.errors, { note: { message: NOTE_TOO_LONG_MESSAGE, waiting: false } });
  assert.equal(NOTE_TOO_LONG_MESSAGE, "La note est trop longue.");
});

test("a contact changed after the note was typed can make it too long: refused too, not sent", () => {
  const room = meetingNoteMaxLength(GWEN);
  const note = "a".repeat(room);
  assert.equal(checkMeetingForm(valid({ note, contactId: "12" }), SEGMENT_CONTEXT, NOW).ok, true);
  // Yann's prefix is shorter than Gwenaëlle's: the same note still fits ; with a longer
  // contact than the one the room was computed for, it no longer does.
  const longName = { id: "15", properties: { firstname: "Jean-Baptiste-Alexandre", lastname: "de Montmorency-Lacroix", jobtitle: "Directeur général adjoint en charge du développement" } };
  const check = checkMeetingForm(valid({ note, contactId: "15" }), { ...SEGMENT_CONTEXT, contacts: [YANN, GWEN, longName] }, NOW);
  assert.equal(check.ok, false);
  assert.equal(check.errors.note.message, NOTE_TOO_LONG_MESSAGE);
});

test("the note typed is trimmed by the route: spaces around do not count against the limit", () => {
  const room = meetingNoteMaxLength(YANN);
  const check = checkMeetingForm(valid({ note: `   ${"a".repeat(room - 3)}   ` }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, true);
  assert.ok(check.statusNote.length <= MAX_STATUS_NOTE_LENGTH);
});

test("an ordinary note never shows the note error", () => {
  const check = checkMeetingForm(valid({ note: "Veut voir la démo" }), SEGMENT_CONTEXT, NOW);
  assert.equal(check.ok, true);
  const bad = checkMeetingForm(valid({ date: "", note: "Veut voir la démo" }), SEGMENT_CONTEXT, NOW);
  assert.equal(bad.ok, false);
  assert.equal("note" in bad.errors, false);
});
