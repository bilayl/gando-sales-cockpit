import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = readFileSync(new URL("../lib/crm/pipeline-rules.ts", import.meta.url), "utf8");
const {
  DEFAULT_STAGES, isStageSkipped, stagesForOffer, technicalStage, canMove, canChangeOffer, meetingMention,
  formatMeetingLabel, formatNextStep, MESSAGE_CLOSED, MESSAGE_FLEX_SKIPPED, MESSAGE_FLEX_MOVE_FIRST,
} =
  await import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64"));

const keys = stages => stages.map(stage => stage.key);

test("le gabarit commun : cinq étapes, dans l'ordre", () => {
  assert.deepEqual(keys(DEFAULT_STAGES), ["rdv_pose", "demo_api_teste", "contrat_signe", "caution_creee", "perdu"]);
  assert.deepEqual(
    DEFAULT_STAGES.map(stage => stage.label),
    ["RDV posé", "Démo / API testé", "Contrat signé", "Caution créée", "Perdu"],
  );
});

test("les clés d'étape sont uniques", () => {
  assert.equal(new Set(keys(DEFAULT_STAGES)).size, DEFAULT_STAGES.length);
});

test("une seule étape gagnée (Caution créée) et une seule étape perdue (Perdu)", () => {
  const won = DEFAULT_STAGES.filter(stage => stage.kind === "won");
  const lost = DEFAULT_STAGES.filter(stage => stage.kind === "lost");
  assert.deepEqual(keys(won), ["caution_creee"]);
  assert.deepEqual(keys(lost), ["perdu"]);
  assert.ok(DEFAULT_STAGES.every(stage => ["open", "won", "lost"].includes(stage.kind)));
});

test("Contrat signé est sauté pour l'offre Flex, et pour elle seule", () => {
  const contract = DEFAULT_STAGES.find(stage => stage.key === "contrat_signe");
  assert.equal(isStageSkipped(contract, "flex"), true);
  assert.equal(isStageSkipped(contract, "swift"), false);
  assert.equal(isStageSkipped(contract, "custom"), false);
  assert.deepEqual(keys(stagesForOffer(DEFAULT_STAGES, "flex")), ["rdv_pose", "demo_api_teste", "caution_creee", "perdu"]);
  assert.deepEqual(keys(stagesForOffer(DEFAULT_STAGES, "swift")), keys(DEFAULT_STAGES));
  assert.deepEqual(keys(stagesForOffer(DEFAULT_STAGES, "custom")), keys(DEFAULT_STAGES));
});

test("aucune autre étape n'est sautée, pour aucune offre", () => {
  for (const offer of ["flex", "swift", "custom"]) {
    const skipped = DEFAULT_STAGES.filter(stage => isStageSkipped(stage, offer)).map(stage => stage.key);
    assert.deepEqual(skipped, offer === "flex" ? ["contrat_signe"] : []);
  }
});

test("le gabarit se range tel quel en base (jsonb) : aller-retour JSON sans perte", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_STAGES)), DEFAULT_STAGES);
});

// ---------------------------------------------------------------------------
// Étape technique HubSpot
// ---------------------------------------------------------------------------

const stage = key => DEFAULT_STAGES.find(item => item.key === key);
const OPEN_KEYS = ["rdv_pose", "demo_api_teste", "contrat_signe"];

test("technicalStage : open vers ouvert, won vers gagne, lost vers perdu", () => {
  assert.equal(technicalStage("open"), "ouvert");
  assert.equal(technicalStage("won"), "gagne");
  assert.equal(technicalStage("lost"), "perdu");
  assert.deepEqual(DEFAULT_STAGES.map(technicalStage), ["ouvert", "ouvert", "ouvert", "gagne", "perdu"]);
});

// ---------------------------------------------------------------------------
// Déplacements
// ---------------------------------------------------------------------------

test("canMove : les déplacements entre étapes ouvertes sont libres, en avant comme en arrière", () => {
  for (const from of OPEN_KEYS) {
    for (const to of OPEN_KEYS) {
      if (to === "contrat_signe") continue; // la règle Flex est testée plus bas
      assert.deepEqual(canMove({ from: stage(from), to: stage(to), offer: "swift" }), { ok: true }, `${from} → ${to}`);
    }
  }
  assert.deepEqual(canMove({ from: stage("demo_api_teste"), to: stage("rdv_pose"), offer: "custom" }), { ok: true });
});

test("canMove : Contrat signé est facultatif, on peut aller de RDV posé à Caution créée", () => {
  for (const offer of ["flex", "swift", "custom", null]) {
    assert.deepEqual(canMove({ from: stage("rdv_pose"), to: stage("caution_creee"), offer }), { ok: true }, String(offer));
    assert.deepEqual(canMove({ from: stage("demo_api_teste"), to: stage("caution_creee"), offer }), { ok: true }, String(offer));
  }
});

test("canMove : Perdu est accessible depuis toute étape ouverte", () => {
  for (const from of OPEN_KEYS) {
    for (const offer of ["flex", "swift", "custom", null]) {
      assert.deepEqual(canMove({ from: stage(from), to: stage("perdu"), offer }), { ok: true }, `${from} ${offer}`);
    }
  }
});

test("canMove : une transaction gagnée ou perdue ne se déplace plus, vers aucune étape", () => {
  assert.equal(MESSAGE_CLOSED, "Une transaction gagnée ou perdue ne se déplace plus.");
  for (const from of ["caution_creee", "perdu"]) {
    for (const to of DEFAULT_STAGES) {
      assert.deepEqual(canMove({ from: stage(from), to, offer: "swift" }), { ok: false, message: MESSAGE_CLOSED }, `${from} → ${to.key}`);
    }
  }
});

test("canMove : une transaction Flex ne peut pas aller dans Contrat signé, depuis aucune étape", () => {
  assert.equal(MESSAGE_FLEX_SKIPPED, "En Flex, l'étape Contrat signé est sautée.");
  for (const from of ["rdv_pose", "demo_api_teste"]) {
    assert.deepEqual(canMove({ from: stage(from), to: stage("contrat_signe"), offer: "flex" }), { ok: false, message: MESSAGE_FLEX_SKIPPED }, from);
  }
  for (const offer of ["swift", "custom", null, undefined]) {
    assert.deepEqual(canMove({ from: stage("demo_api_teste"), to: stage("contrat_signe"), offer }), { ok: true }, String(offer));
  }
});

test("canMove : le refus « gagnée ou perdue » passe avant la règle Flex", () => {
  assert.deepEqual(canMove({ from: stage("caution_creee"), to: stage("contrat_signe"), offer: "flex" }), { ok: false, message: MESSAGE_CLOSED });
});

test("canChangeOffer : passer en Flex à Contrat signé est refusé, partout ailleurs c'est permis", () => {
  assert.equal(MESSAGE_FLEX_MOVE_FIRST, "Déplacez d'abord la transaction : en Flex, l'étape Contrat signé est sautée.");
  assert.deepEqual(canChangeOffer({ stage: stage("contrat_signe"), offer: "flex" }), { ok: false, message: MESSAGE_FLEX_MOVE_FIRST });
  assert.deepEqual(canChangeOffer({ stage: stage("contrat_signe"), offer: "swift" }), { ok: true });
  assert.deepEqual(canChangeOffer({ stage: stage("contrat_signe"), offer: "custom" }), { ok: true });
  for (const key of ["rdv_pose", "demo_api_teste", "caution_creee", "perdu"]) {
    assert.deepEqual(canChangeOffer({ stage: stage(key), offer: "flex" }), { ok: true }, key);
  }
  assert.deepEqual(canChangeOffer({ stage: null, offer: "flex" }), { ok: true });
});

// ---------------------------------------------------------------------------
// Mention de rendez-vous
// ---------------------------------------------------------------------------

const NOW = "2026-12-17T09:30:00Z"; // jeudi 17/12/2026, 10 h 30 à Paris
const mention = (meetings, extra = {}) => meetingMention({ stageKey: "demo_api_teste", createdAt: "2026-12-10T09:00:00Z", meetings, now: NOW, ...extra });

test("meetingMention : un rendez-vous à venir (résultat vide, SCHEDULED ou UNREVIEWED) donne « planifie »", () => {
  for (const outcome of ["", "SCHEDULED", "UNREVIEWED", null, undefined, "scheduled"]) {
    assert.deepEqual(mention([{ start: "2026-12-17T10:00:00Z", outcome }]), { kind: "planifie", at: "2026-12-17T10:00:00.000Z" }, String(outcome));
  }
});

test("meetingMention : plusieurs rendez-vous à venir, le plus proche", () => {
  const result = mention([
    { start: "2026-12-20T10:00:00Z", outcome: "SCHEDULED" },
    { start: "2026-12-18T10:00:00Z", outcome: "SCHEDULED" },
    { start: "2026-12-19T10:00:00Z", outcome: "SCHEDULED" },
  ]);
  assert.deepEqual(result, { kind: "planifie", at: "2026-12-18T10:00:00.000Z" });
});

test("meetingMention : un rendez-vous passé, ou qui commence à l'instant même, n'est pas à venir", () => {
  assert.equal(mention([{ start: "2026-12-17T09:29:59Z", outcome: "SCHEDULED" }]), null);
  assert.equal(mention([{ start: NOW, outcome: "SCHEDULED" }]), null);
});

test("meetingMention : un rendez-vous à venir déjà traité n'est pas « planifie »", () => {
  assert.equal(mention([{ start: "2026-12-18T10:00:00Z", outcome: "COMPLETED" }]), null);
});

test("meetingMention : « a_reprogrammer » quand le dernier rendez-vous est un NO_SHOW ou annulé", () => {
  for (const outcome of ["NO_SHOW", "CANCELED", "no_show"]) {
    assert.deepEqual(mention([{ start: "2026-12-16T10:00:00Z", outcome }]), { kind: "a_reprogrammer" }, outcome);
  }
});

test("meetingMention : seul le dernier rendez-vous compte pour « a_reprogrammer »", () => {
  assert.equal(mention([
    { start: "2026-12-10T10:00:00Z", outcome: "NO_SHOW" },
    { start: "2026-12-14T10:00:00Z", outcome: "COMPLETED" },
  ]), null);
  assert.deepEqual(mention([
    { start: "2026-12-14T10:00:00Z", outcome: "COMPLETED" },
    { start: "2026-12-10T10:00:00Z", outcome: "NO_SHOW" },
    { start: "2026-12-16T10:00:00Z", outcome: "CANCELED" },
  ]), { kind: "a_reprogrammer" });
});

test("meetingMention : un nouveau rendez-vous à venir après un NO_SHOW redonne « planifie »", () => {
  assert.deepEqual(mention([
    { start: "2026-12-15T10:00:00Z", outcome: "NO_SHOW" },
    { start: "2026-12-21T10:00:00Z", outcome: "SCHEDULED" },
  ]), { kind: "planifie", at: "2026-12-21T10:00:00.000Z" });
});

test("meetingMention : un rendez-vous à venir annulé après un NO_SHOW reste « a_reprogrammer »", () => {
  assert.deepEqual(mention([
    { start: "2026-12-15T10:00:00Z", outcome: "NO_SHOW" },
    { start: "2026-12-21T10:00:00Z", outcome: "CANCELED" },
  ]), { kind: "a_reprogrammer" });
});

const confirm = (createdAt, now, extra = {}) => meetingMention({ stageKey: "rdv_pose", createdAt, meetings: [], now, ...extra });

test("meetingMention : « a_confirmer » le lendemain de la création, pas le jour même", () => {
  assert.deepEqual(confirm("2026-12-16T08:00:00Z", "2026-12-17T09:30:00Z"), { kind: "a_confirmer" });
  assert.equal(confirm("2026-12-17T07:00:00Z", "2026-12-17T20:00:00Z"), null);
  assert.equal(confirm("2026-12-17T07:00:00Z", "2026-12-17T07:00:00Z"), null);
  assert.deepEqual(confirm("2026-12-10T08:00:00Z", "2026-12-17T09:30:00Z"), { kind: "a_confirmer" });
});

test("meetingMention : « a_confirmer » se décide à minuit, heure de Paris (hiver)", () => {
  // créée à 23 h 30 à Paris le 16 ; à 00 h 30 le 17 à Paris, c'est le lendemain (même jour en UTC)
  assert.deepEqual(confirm("2026-12-16T22:30:00Z", "2026-12-16T23:30:00Z"), { kind: "a_confirmer" });
  // créée à 00 h 30 le 17 à Paris : encore le même jour à 23 h 59, le lendemain à minuit
  assert.equal(confirm("2026-12-16T23:30:00Z", "2026-12-17T22:59:00Z"), null);
  assert.deepEqual(confirm("2026-12-16T23:30:00Z", "2026-12-17T23:00:00Z"), { kind: "a_confirmer" });
});

test("meetingMention : « a_confirmer » se décide à minuit, heure de Paris (été)", () => {
  assert.equal(confirm("2026-07-01T10:00:00Z", "2026-07-01T21:59:00Z"), null); // 23 h 59 à Paris
  assert.deepEqual(confirm("2026-07-01T10:00:00Z", "2026-07-01T22:00:00Z"), { kind: "a_confirmer" }); // minuit à Paris
});

test("meetingMention : « a_confirmer » seulement à RDV posé et sans aucun rendez-vous", () => {
  assert.equal(confirm("2026-12-10T08:00:00Z", NOW, { stageKey: "demo_api_teste" }), null);
  assert.equal(confirm("2026-12-10T08:00:00Z", NOW, { stageKey: "caution_creee" }), null);
  assert.equal(confirm("2026-12-10T08:00:00Z", NOW, { meetings: [{ start: "2026-12-12T10:00:00Z", outcome: "COMPLETED" }] }), null);
  assert.equal(confirm(null, NOW), null);
  assert.equal(confirm("pas une date", NOW), null);
});

test("meetingMention : un rendez-vous à venir passe avant « a_confirmer » et « a_reprogrammer »", () => {
  assert.deepEqual(
    meetingMention({ stageKey: "rdv_pose", createdAt: "2026-12-10T08:00:00Z", meetings: [{ start: "2026-12-18T10:00:00Z", outcome: "SCHEDULED" }], now: NOW }),
    { kind: "planifie", at: "2026-12-18T10:00:00.000Z" },
  );
});

test("meetingMention : l'heure peut être un nombre (millisecondes) ou une Date", () => {
  assert.deepEqual(mention([{ start: Date.parse("2026-12-18T10:00:00Z"), outcome: "" }]), { kind: "planifie", at: "2026-12-18T10:00:00.000Z" });
  assert.deepEqual(mention([{ start: new Date("2026-12-18T10:00:00Z"), outcome: "" }]), { kind: "planifie", at: "2026-12-18T10:00:00.000Z" });
  assert.equal(mention([{ start: null, outcome: "" }, { start: "pas une date", outcome: "" }]), null);
});

// ---------------------------------------------------------------------------
// Libellés
// ---------------------------------------------------------------------------

test("formatMeetingLabel : le libellé de la maquette, heure de Paris", () => {
  assert.equal(formatMeetingLabel("2026-12-16T10:00:00Z"), "RDV mer. 16/12 à 11 h 00");
  assert.equal(formatMeetingLabel("2026-07-01T09:05:00Z"), "RDV mer. 01/07 à 11 h 05");
  assert.equal(formatMeetingLabel("2026-12-16T23:00:00Z"), "RDV jeu. 17/12 à 00 h 00");
  assert.equal(formatMeetingLabel(Date.parse("2026-12-16T10:00:00Z")), "RDV mer. 16/12 à 11 h 00");
  assert.equal(formatMeetingLabel("pas une date"), "");
});

test("formatNextStep : « RDV prévu le 17/12/2026 à 14:00 », heure de Paris", () => {
  assert.equal(formatNextStep("2026-12-17T13:00:00Z"), "RDV prévu le 17/12/2026 à 14:00");
  assert.equal(formatNextStep("2026-07-01T07:05:00Z"), "RDV prévu le 01/07/2026 à 09:05");
  assert.equal(formatNextStep("n'importe quoi"), "");
});
