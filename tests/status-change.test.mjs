import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "status-change-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const source = read("status-change");
assert.ok(source.includes('from "./prospection"'), "the module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "status-change.mjs"), source.replace('from "./prospection"', 'from "./prospection.mjs"'));
const mod = await import(pathToFileURL(join(dir, "status-change.mjs")).href);

const {
  StatusChangeError,
  PROSPECTION_SOURCE,
  parseStatusBody,
  formatNoteReminder,
  buildProspectionNote,
  missingHubSpotField,
  missingFieldMessage,
  localCacheColumns,
} = mod;

const refuses = (body, message) => {
  assert.throws(() => parseStatusBody(body), error => {
    assert.ok(error instanceof StatusChangeError);
    assert.equal(error.code, "CORPS_INVALIDE");
    assert.equal(error.status, 400);
    assert.equal(error.message, message);
    return true;
  }, JSON.stringify(body));
};

// ---------------------------------------------------------------------------
// parseStatusBody
// ---------------------------------------------------------------------------

test("parseStatusBody refuses a body that is not a plain object", () => {
  for (const body of [null, undefined, "RDV_POSE", 3, [], [{ resultat: "RDV_POSE" }]]) refuses(body, "Corps de la requête invalide.");
});

test("parseStatusBody wants exactly one of resultat and statut, with a known value", () => {
  refuses({ resultat: "RDV_POSE", statut: "RDV posé" }, "Envoyez un résultat d’appel ou un statut, pas les deux.");
  refuses({}, "Indiquez un résultat d’appel ou un statut.");
  refuses({ resultat: null, statut: null }, "Indiquez un résultat d’appel ou un statut.");
  refuses({ resultat: "RACCROCHE" }, "Résultat d’appel inconnu.");
  refuses({ resultat: "Pas de réponse" }, "Résultat d’appel inconnu.");
  refuses({ statut: "Gagné" }, "Statut de prospection inconnu.");
  refuses({ statut: 2 }, "Statut de prospection inconnu.");
});

test("parseStatusBody refuses fields of the wrong type", () => {
  refuses({ resultat: "A_RAPPELER", rappel: 1765958400000 }, "La date de rappel n’est pas valide.");
  refuses({ statut: "Tentative", rappel: {} }, "La date de rappel n’est pas valide.");
  refuses({ resultat: "ECARTER", motif: 3 }, "Ce motif d’écart n’existe pas.");
  refuses({ statut: "Écarté", motif: ["autre"] }, "Ce motif d’écart n’existe pas.");
  refuses({ resultat: "RDV_POSE", note: 12 }, "La note n’est pas valide.");
  refuses({ statut: "RDV posé", note: "x".repeat(20001) }, "La note est trop longue.");
  refuses({ resultat: "MAUVAIS_CONTACT", contactId: "12a" }, "Identifiant de contact invalide.");
  refuses({ resultat: "MAUVAIS_CONTACT", contactId: -4 }, "Identifiant de contact invalide.");
  refuses({ resultat: "MAUVAIS_CONTACT", contactId: 1.5 }, "Identifiant de contact invalide.");
});

test("parseStatusBody, end of call: keeps the known keys present, drops empty ones and extra keys", () => {
  assert.deepEqual(parseStatusBody({ resultat: "RDV_POSE" }), { resultat: "RDV_POSE" });
  assert.deepEqual(
    parseStatusBody({ resultat: "A_RAPPELER", rappel: "2026-12-22T09:00", motif: "", note: "  Rappeler Paul \n", contactId: "", extra: 1, statut: undefined }),
    { resultat: "A_RAPPELER", rappel: "2026-12-22T09:00", note: "Rappeler Paul" },
  );
  assert.deepEqual(parseStatusBody({ resultat: "A_RAPPELER", rappel: null, note: "   " }), { resultat: "A_RAPPELER" });
  assert.deepEqual(parseStatusBody({ resultat: "A_RAPPELER", rappel: "" }), { resultat: "A_RAPPELER" });
  assert.deepEqual(parseStatusBody({ resultat: "MAUVAIS_CONTACT", contactId: 12345 }), { resultat: "MAUVAIS_CONTACT", contactId: "12345" });
  assert.deepEqual(parseStatusBody({ resultat: "MAUVAIS_CONTACT", contactId: "678" }), { resultat: "MAUVAIS_CONTACT", contactId: "678" });
  // Business rules are not checked here: an unknown motif goes through.
  assert.deepEqual(parseStatusBody({ resultat: "ECARTER", motif: "fache" }), { resultat: "ECARTER", motif: "fache" });
  assert.equal(parseStatusBody({ resultat: "RDV_POSE", note: "x".repeat(20000) }).note.length, 20000);
});

test("parseStatusBody, manual edit: undefined keeps the date, null or empty clears it, contactId is ignored", () => {
  assert.deepEqual(parseStatusBody({ statut: "Tentative" }), { statut: "Tentative" });
  assert.deepEqual(parseStatusBody({ statut: "Tentative", rappel: null }), { statut: "Tentative", rappel: null });
  assert.deepEqual(parseStatusBody({ statut: "Tentative", rappel: "" }), { statut: "Tentative", rappel: null });
  assert.deepEqual(parseStatusBody({ statut: "À relancer", rappel: "2026-12-22T08:00:00Z" }), { statut: "À relancer", rappel: "2026-12-22T08:00:00Z" });
  assert.deepEqual(
    parseStatusBody({ statut: "Écarté", motif: "hors_cible", note: "Trop petit", contactId: "abc", foo: "bar" }),
    { statut: "Écarté", motif: "hors_cible", note: "Trop petit" },
  );
});

// ---------------------------------------------------------------------------
// formatNoteReminder
// ---------------------------------------------------------------------------

test("formatNoteReminder gives Paris time in winter and summer, whatever TZ says", () => {
  const previous = process.env.TZ;
  try {
    for (const tz of ["UTC", "America/New_York", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      assert.equal(formatNoteReminder("2026-12-17T08:00:00.000Z"), "17/12/2026 à 09:00", tz);
      assert.equal(formatNoteReminder("2026-07-01T22:30:00.000Z"), "02/07/2026 à 00:30", tz);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

// ---------------------------------------------------------------------------
// buildProspectionNote
// ---------------------------------------------------------------------------

test("note at the end of a call, with a callback date and a comment", () => {
  const note = buildProspectionNote({
    input: { resultat: "PAS_DE_REPONSE", note: "Standard fermé" },
    state: { statut: "Tentative", rappel: "2026-12-17T08:00:00.000Z", motif: null },
    actor: { email: "khoi@gando.app", name: "Khoi" },
  });
  assert.equal(note, "Fin d'appel : Pas de réponse\nRappel : 17/12/2026 à 09:00\nStandard fermé\nPar Khoi, depuis gando.pro");
});

test("note of a manual edit, without date nor comment, signed with the email when there is no name", () => {
  const note = buildProspectionNote({
    input: { statut: "RDV posé" },
    state: { statut: "RDV posé", rappel: null, motif: null },
    actor: { email: "olivier@gando.app" },
  });
  assert.equal(note, "Prospection modifiée : RDV posé\nPar olivier@gando.app, depuis gando.pro");
  const anonymous = buildProspectionNote({ input: { statut: "À contacter" }, state: { statut: "À contacter", rappel: null, motif: null }, actor: { email: "" } });
  assert.equal(anonymous, "Prospection modifiée : À contacter\nPar un utilisateur, depuis gando.pro");
});

test("note of a discarded account carries the motif label and a multi-line comment as typed", () => {
  const note = buildProspectionNote({
    input: { resultat: "ECARTER", motif: "deja_equipe", note: "Déjà chez un concurrent\nRevoir en 2028" },
    state: { statut: "Écarté", rappel: null, motif: "deja_equipe" },
    actor: { email: "khoi@gando.app", name: "Khoi" },
  });
  assert.equal(note, "Fin d'appel : Écarter\nMotif : Déjà équipé\nDéjà chez un concurrent\nRevoir en 2028\nPar Khoi, depuis gando.pro");
});

// ---------------------------------------------------------------------------
// missingHubSpotField
// ---------------------------------------------------------------------------

const PROPERTIES = { statut_prospection: "RDV posé", date_de_rappel: "", motif_ecart: "", nb_tentatives: "0" };
const hubspotError = (message, details) => Object.assign(new Error(message), { status: 400, details });

test("missingHubSpotField names a missing property", () => {
  const message = 'Property values were not valid: [{"isValid":false,"message":"Property \\"motif_ecart\\" does not exist","error":"PROPERTY_DOESNT_EXIST","name":"motif_ecart","localizedErrorMessage":"Property \\"motif_ecart\\" does not exist"}]';
  const error = hubspotError(message, { status: "error", message, category: "VALIDATION_ERROR" });
  assert.equal(missingHubSpotField(error, PROPERTIES), "motif_ecart");
  assert.equal(missingFieldMessage("motif_ecart"), "Champ HubSpot manquant : motif_ecart. Voir GAN-2000.");
});

test("missingHubSpotField names a missing option with the value written", () => {
  const message = 'Property values were not valid: [{"isValid":false,"message":"RDV posé was not one of the allowed options","error":"INVALID_OPTION","name":"statut_prospection"}]';
  assert.equal(missingHubSpotField(hubspotError(message, {}), PROPERTIES), "option « RDV posé » de statut_prospection");
});

test("missingHubSpotField reads escaped JSON inside details and the errors array", () => {
  const inner = '[{\\"isValid\\":false,\\"error\\":\\"PROPERTY_DOESNT_EXIST\\",\\"name\\":\\"nb_tentatives\\"}]';
  assert.equal(missingHubSpotField(hubspotError("HubSpot API 400", { message: `Property values were not valid: ${inner}` }), PROPERTIES), "nb_tentatives");
  const errorsArray = {
    status: "error",
    message: "Validation failed",
    errors: [{ message: "Property does not exist", code: "PROPERTY_DOESNT_EXIST", context: { propertyName: ["date_de_rappel"] } }],
  };
  assert.equal(missingHubSpotField(hubspotError("Validation failed", errorsArray), PROPERTIES), "date_de_rappel");
  assert.equal(missingHubSpotField(hubspotError("x", { message: 'list: [{"error":"PROPERTY_DOESNT_EXIST","name":"qualite_contact"}]' }), { qualite_contact: "mauvais_contact" }), "qualite_contact");
});

test("missingHubSpotField returns null for another error or an unknown property", () => {
  assert.equal(missingHubSpotField(hubspotError("Rate limit", { category: "RATE_LIMITS" }), PROPERTIES), null);
  assert.equal(missingHubSpotField(new Error("UNAUTHORIZED"), PROPERTIES), null);
  assert.equal(missingHubSpotField(null, PROPERTIES), null);
  assert.equal(missingHubSpotField("PROPERTY_DOESNT_EXIST", PROPERTIES), null);
  const unknown = 'Property values were not valid: [{"isValid":false,"error":"PROPERTY_DOESNT_EXIST","name":"autre_champ"}]';
  assert.equal(missingHubSpotField(hubspotError(unknown, {}), PROPERTIES), null);
});

// ---------------------------------------------------------------------------
// localCacheColumns
// ---------------------------------------------------------------------------

test("localCacheColumns writes the status, the date and the source, the note only when there is one", () => {
  assert.equal(PROSPECTION_SOURCE, "gando_pro");
  assert.deepEqual(localCacheColumns({ statut: "Tentative", rappel: "2026-12-18T08:00:00.000Z" }, "Standard fermé"), {
    prospecting_status: "Tentative",
    qualification_status: "Tentative",
    qualification_next_action_at: "2026-12-18T08:00:00.000Z",
    qualification_source: "gando_pro",
    qualification_reason: "Standard fermé",
  });
  assert.deepEqual(localCacheColumns({ statut: "RDV posé", rappel: null }, undefined), {
    prospecting_status: "RDV posé",
    qualification_status: "RDV posé",
    qualification_next_action_at: null,
    qualification_source: "gando_pro",
  });
});
