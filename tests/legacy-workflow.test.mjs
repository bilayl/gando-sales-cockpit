import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "legacy-workflow-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const source = read("legacy-workflow");
assert.ok(source.includes('from "./prospection"'), "the module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "legacy-workflow.mjs"), source.replace('from "./prospection"', 'from "./prospection.mjs"'));
const mod = await import(pathToFileURL(join(dir, "legacy-workflow.mjs")).href);
const prospection = await import(pathToFileURL(join(dir, "prospection.mjs")).href);

const {
  LEGACY_WORKFLOW_ACTIONS,
  LegacyWorkflowError,
  CRM_CARD_BOILERPLATE_REASON,
  legacyWorkflowBody,
  legacyWorkflowResponse,
  parseLegacyWorkflowAction,
} = mod;
const { applyCallResult, nextBusinessDay } = prospection;

// Wednesday 17 December 2025, 15:00 Paris.
const NOW = new Date("2025-12-17T14:00:00.000Z");
const NEXT_BUSINESS_DAY = nextBusinessDay(NOW);
const blank = { statut: "À contacter", rappel: null, motif: null, tentatives: 0, client: false, rdvManque: false };
const FOLLOW_UP = applyCallResult(blank, { resultat: "ECHANGE_A_SUIVRE" }, NOW).rappel;
const FUTURE = "2026-01-15T10:00:00.000Z";

const EXPECTED = {
  NEW: { statut: "À contacter", rappel: null },
  OPEN: { statut: "À contacter", rappel: null },
  ATTEMPTED_TO_CONTACT: { statut: "Tentative", rappel: NEXT_BUSINESS_DAY },
  CONNECTED: { statut: "Contact établi", rappel: FOLLOW_UP },
  FOLLOW_UP: { statut: "À relancer", rappel: NEXT_BUSINESS_DAY },
  LATER: { statut: "À relancer", rappel: NEXT_BUSINESS_DAY },
  DEMO_SCHEDULED: { statut: "RDV posé", rappel: null },
  OPEN_DEAL: { statut: "RDV posé", rappel: null },
  WON: { statut: "RDV posé", rappel: null },
  NOT_INTERESTED: { statut: "Écarté", rappel: null, motif: "pas_interesse" },
  LOST: { statut: "Écarté", rappel: null, motif: "autre" },
};
const WITH_DATE = ["ATTEMPTED_TO_CONTACT", "CONNECTED", "FOLLOW_UP", "LATER"];

const refuses = (body, message) => {
  assert.throws(() => legacyWorkflowBody(body, NOW), error => {
    assert.ok(error instanceof LegacyWorkflowError);
    assert.equal(error.status, 400);
    assert.equal(error.message, message);
    return true;
  }, JSON.stringify(body));
};

test("the table covers the 11 old actions", () => {
  assert.deepEqual([...LEGACY_WORKFLOW_ACTIONS].sort(), Object.keys(EXPECTED).sort());
});

test("the defaults are the call result defaults", () => {
  // Wednesday: next business day is Thursday 9:00 Paris, J+3 is Saturday, moved to Monday 9:00 Paris.
  assert.equal(NEXT_BUSINESS_DAY, "2025-12-18T08:00:00.000Z");
  assert.equal(FOLLOW_UP, "2025-12-22T08:00:00.000Z");
});

test("each action gives its status, default date and reason code", () => {
  for (const [action, expected] of Object.entries(EXPECTED)) {
    const { action: parsed, body } = legacyWorkflowBody({ action }, NOW);
    assert.equal(parsed, action);
    assert.deepEqual(body, {
      statut: expected.statut,
      rappel: expected.rappel,
      ...(expected.motif ? { motif: expected.motif } : {}),
    }, action);
  }
});

test("a valid future date is kept for the statuses with a date", () => {
  for (const action of WITH_DATE) {
    assert.equal(legacyWorkflowBody({ action, reminderAt: FUTURE }, NOW).body.rappel, FUTURE, action);
  }
  // Offsetless date-time (datetime-local input) is read as Paris time, as on the single path.
  assert.equal(legacyWorkflowBody({ action: "LATER", reminderAt: "2026-01-15T11:00" }, NOW).body.rappel, FUTURE);
});

test("an absent, invalid or past date falls back to the default", () => {
  const values = [undefined, null, "", "   ", "pas une date", "2025-02-30T10:00:00.000Z", "2025-12-17", "2025-12-17T13:00:00.000Z", NOW.toISOString(), 1765958400000, {}];
  for (const action of WITH_DATE) {
    for (const reminderAt of values) {
      assert.equal(legacyWorkflowBody({ action, reminderAt }, NOW).body.rappel, EXPECTED[action].rappel, `${action} ${String(reminderAt)}`);
    }
  }
});

test("the date is cleared for the statuses without a date, even when supplied", () => {
  for (const action of Object.keys(EXPECTED).filter(name => !WITH_DATE.includes(name))) {
    assert.equal(legacyWorkflowBody({ action, reminderAt: FUTURE }, NOW).body.rappel, null, action);
  }
});

test("the reason becomes the note comment, except the CRM card boilerplate", () => {
  assert.equal(legacyWorkflowBody({ action: "CONNECTED", reason: "  Rappeler le gérant  " }, NOW).body.note, "Rappeler le gérant");
  assert.equal(CRM_CARD_BOILERPLATE_REASON, "Statut modifié depuis la fiche CRM");
  for (const reason of [CRM_CARD_BOILERPLATE_REASON, `  ${CRM_CARD_BOILERPLATE_REASON} `, "", "   ", null, undefined, 3]) {
    assert.equal("note" in legacyWorkflowBody({ action: "OPEN", reason }, NOW).body, false, String(reason));
  }
});

test("task, calendar, note flags and contactId are ignored", () => {
  const { body } = legacyWorkflowBody({
    action: "FOLLOW_UP", reminderAt: FUTURE, createTask: true, createCalendarEvent: true, createNote: false, contactId: "42",
  }, NOW);
  assert.deepEqual(body, { statut: "À relancer", rappel: FUTURE });
});

test("an unknown or missing action is refused", () => {
  refuses({ action: "GAGNE" }, "Action de workflow inconnue.");
  refuses({ action: "won" }, "Action de workflow inconnue.");
  refuses({ action: 3 }, "Indiquez une action de workflow.");
  refuses({}, "Indiquez une action de workflow.");
  refuses({ action: "  " }, "Indiquez une action de workflow.");
  refuses(null, "Indiquez une action de workflow.");
  refuses([], "Indiquez une action de workflow.");
  assert.equal(parseLegacyWorkflowAction(" WON "), "WON");
});

test("the response keeps the shape the old screens read", () => {
  const result = {
    company: { id: "123", statut: "À relancer", rappel: FUTURE, motif: null, tentatives: 2 },
    note: { id: "9" },
  };
  assert.deepEqual(legacyWorkflowResponse("LATER", result), {
    company: {
      id: "123",
      properties: {
        statut_prospection: "À relancer",
        date_de_rappel: FUTURE,
        motif_ecart: "",
        nb_tentatives: "2",
        prospecting_status: "À relancer",
        qualification_status: "À relancer",
        qualification_next_action_at: FUTURE,
      },
    },
    contact: null,
    task: null,
    note: { id: "9" },
    calendar: { created: false },
    workflow: { action: "LATER", reminderAt: FUTURE, contactId: null, automationOwner: "company" },
  });
  const discarded = legacyWorkflowResponse("LOST", {
    company: { id: "123", statut: "Écarté", rappel: null, motif: "autre", tentatives: 0 },
    note: null,
  });
  assert.equal(discarded.company.properties.date_de_rappel, "");
  assert.equal(discarded.company.properties.qualification_next_action_at, "");
  assert.equal(discarded.company.properties.motif_ecart, "autre");
  assert.equal(discarded.workflow.reminderAt, null);
  assert.equal(discarded.note, null);
});
