import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Load the real production modules, without adding an external test runner to
// Next.js. Node 22+ strips the TypeScript annotations; the transactions module
// imports ./prospection (the reasons to discard), so both go to a temporary folder.
const dir = mkdtempSync(join(tmpdir(), "transactions-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = name => stripTypeScriptTypes(readFileSync(new URL(`../lib/crm/${name}.ts`, import.meta.url), "utf8"));
const source = read("transactions");
assert.ok(source.includes('from "./prospection"'), "the transactions module no longer imports ./prospection: update this loader");
writeFileSync(join(dir, "prospection.mjs"), read("prospection"));
writeFileSync(join(dir, "transactions.mjs"), source.replace('from "./prospection"', 'from "./prospection.mjs"'));
const {
  GANDO_STAGES,
  OFFERS,
  STAGE_LOST,
  STAGE_WON,
  LOST_REASONS,
  LOST_INFO,
  lostConfirmation,
  pipelineLabel,
  readPipelineGroups,
  readCard,
  readBoard,
  stagesFor,
  findPipeline,
  defaultPipeline,
  matchesSearch,
  buildColumns,
  cardAction,
  stageTone,
  ownerFirstName,
  ownerInitial,
  moveCard,
  removeCard,
  setCardOffer,
  adjustCount,
} = await import(pathToFileURL(join(dir, "transactions.mjs")).href);

const card = (over = {}) => ({
  id: "d1", stageKey: "rdv_pose", companyName: "Atlantic Location", city: "Nantes", offer: null,
  mention: null, nextStep: "", ownerName: "Khoi Nguyen", hubspotUrl: null, ...over,
});
const GROUPS = {
  gando: [{ ref: "g1", kind: "gando", name: "Loueurs Ouest · Bilayl", count: 7 }, { ref: "g2", kind: "gando", name: "Camping-cars Bretagne", count: 4 }],
  hubspot: [{ ref: "h1", kind: "hubspot", name: "Cible prio", count: 23 }],
};

// ---------------------------------------------------------------------------
// Constants of the ticket
// ---------------------------------------------------------------------------

test("a gando.pro pipeline has 4 columns, in the order of the template, and no « Perdu » column", () => {
  assert.deepEqual(GANDO_STAGES.map(stage => stage.label), ["RDV posé", "Démo / API testé", "Contrat signé", "Caution créée"]);
  assert.equal(GANDO_STAGES.some(stage => stage.key === STAGE_LOST), false);
  assert.equal(STAGE_LOST, "perdu");
  assert.equal(GANDO_STAGES[3].key, STAGE_WON);
});

test("three offers, Flex, Swift and Custom", () => {
  assert.deepEqual([...OFFERS], ["Flex", "Swift", "Custom"]);
});

test("the reasons of « Marquer comme perdue » are the six of the ticket, in order", () => {
  assert.deepEqual(LOST_REASONS.map(reason => reason.label), ["Pas intéressé", "Hors cible", "Numéro invalide", "Injoignable", "Déjà équipé", "Autre"]);
  assert.deepEqual(LOST_REASONS.map(reason => reason.value), ["pas_interesse", "hors_cible", "numero_invalide", "injoignable", "deja_equipe", "autre"]);
});

test("the messages of the lost window", () => {
  assert.equal(LOST_INFO, "L’entreprise passe en Écarté dans la prospection.");
  assert.equal(lostConfirmation("Mayenne Utilitaires"), "Transaction perdue. Mayenne Utilitaires passe en Écarté.");
});

test("the selector shows « nom · nombre »", () => {
  assert.equal(pipelineLabel({ name: "Loueurs Ouest · Bilayl", count: 7 }), "Loueurs Ouest · Bilayl · 7");
  assert.equal(pipelineLabel({ name: "Cible prio", count: 0 }), "Cible prio · 0");
});

// ---------------------------------------------------------------------------
// What the routes answer
// ---------------------------------------------------------------------------

test("the pipelines are read from two groups", () => {
  const groups = readPipelineGroups({
    gando: [{ ref: "g1", name: "Loueurs Ouest · Bilayl", count: 7 }],
    hubspot: [{ id: 12, label: "Cible prio", dealCount: 23 }],
  });
  assert.deepEqual(groups.gando, [{ ref: "g1", kind: "gando", name: "Loueurs Ouest · Bilayl", count: 7 }]);
  assert.deepEqual(groups.hubspot, [{ ref: "12", kind: "hubspot", name: "Cible prio", count: 23 }]);
});

test("the pipelines are read from one list that says which are gando.pro and which are HubSpot", () => {
  const list = [{ ref: "g1", kind: "gando", name: "A", count: 1 }, { ref: "h1", type: "hubspot", name: "B", total: 2 }, { id: "x" }, null, "nope"];
  for (const body of [list, { pipelines: list }]) {
    const groups = readPipelineGroups(body);
    assert.deepEqual(groups.gando.map(pipeline => pipeline.ref), ["g1"]);
    assert.deepEqual(groups.hubspot.map(pipeline => [pipeline.ref, pipeline.count]), [["h1", 2]]);
  }
});

test("nothing readable gives no pipeline", () => {
  assert.deepEqual(readPipelineGroups(null), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ error: "x" }), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ gando: [{ name: "no ref" }] }), { gando: [], hubspot: [] });
});

test("a card is read with its company, city, offer, mention, next step and owner", () => {
  const read = readCard({
    id: 501, stageKey: "rdv_pose", company: { name: "Atlantic Location", city: "Nantes" }, offre: "swift",
    mention: { kind: "reschedule", label: "Rendez-vous à reprogrammer" }, hsNextStep: "Rappeler", owner: { name: "Khoi Nguyen" },
    hubspotUrl: "https://app.hubspot.com/contacts/1/deal/501",
  });
  assert.deepEqual(read, {
    id: "501", stageKey: "rdv_pose", companyName: "Atlantic Location", city: "Nantes", offer: "Swift",
    mention: { kind: "reschedule", label: "Rendez-vous à reprogrammer" }, nextStep: "Rappeler", ownerName: "Khoi Nguyen",
    hubspotUrl: "https://app.hubspot.com/contacts/1/deal/501",
  });
});

test("a flat card is read too, and the offer is matched without regard to case", () => {
  const read = readCard({ id: "7", stage: "contrat_signe", companyName: "Bocage Auto", city: "Bressuire", offer: "CUSTOM", ownerName: "Bilayl" });
  assert.equal(read.offer, "Custom");
  assert.equal(read.companyName, "Bocage Auto");
  assert.equal(read.stageKey, "contrat_signe");
  assert.equal(read.mention, null);
  assert.equal(read.nextStep, "");
  assert.equal(readCard({ id: "7", stageKey: "x", offer: "Premium" }).offer, null);
});

test("a mention given as a text is read, its kind found from the words", () => {
  assert.deepEqual(readCard({ id: "1", stageKey: "a", mention: "Rendez-vous à reprogrammer" }).mention, { kind: "reschedule", label: "Rendez-vous à reprogrammer" });
  assert.deepEqual(readCard({ id: "1", stageKey: "a", mention: "Rendez-vous à confirmer" }).mention, { kind: "confirm", label: "Rendez-vous à confirmer" });
  assert.deepEqual(readCard({ id: "1", stageKey: "a", mention: "RDV mer. 16/12 à 11 h 00" }).mention, { kind: "upcoming", label: "RDV mer. 16/12 à 11 h 00" });
  assert.deepEqual(readCard({ id: "1", stageKey: "a", mention: { kind: "confirm", label: "x" } }).mention, { kind: "confirm", label: "x" });
  assert.equal(readCard({ id: "1", stageKey: "a", mention: "  " }).mention, null);
  assert.equal(readCard({ id: "1", stageKey: "a", mention: { kind: "upcoming" } }).mention, null);
});

test("a card without id or stage is not a card", () => {
  assert.equal(readCard({ stageKey: "a" }), null);
  assert.equal(readCard({ id: "1" }), null);
  assert.equal(readCard(null), null);
  assert.equal(readCard("x"), null);
});

test("a gando.pro board keeps the 4 columns of the template, a HubSpot board the stages of HubSpot in its order", () => {
  assert.deepEqual(stagesFor("gando", []), [...GANDO_STAGES]);
  assert.deepEqual(stagesFor("gando", [{ key: "rdv_pose", label: "RDV posé" }, { key: "perdu", label: "Perdu" }]).map(stage => stage.key), ["rdv_pose"]);
  const hubspot = [{ key: "s1", label: "Contacté" }, { key: "s2", label: "Réponse obtenue" }, { key: "s9", label: "A contacter ultérieurement" }];
  assert.deepEqual(stagesFor("hubspot", hubspot), hubspot);
  assert.deepEqual(stagesFor("hubspot", []), []);
});

test("a board is read with its stages and its cards", () => {
  const board = readBoard({
    stages: [{ key: "s1", label: "Contacté" }, { id: "s2", name: "Réponse obtenue" }],
    deals: [{ id: "1", stageKey: "s1", companyName: "Azur Loc" }, { id: "2" }, { id: "3", stageKey: "s2", companyName: "Alsace Rent" }],
  }, { ref: "h1", kind: "hubspot", name: "Cible prio" });
  assert.equal(board.ref, "h1");
  assert.equal(board.name, "Cible prio");
  assert.deepEqual(board.stages, [{ key: "s1", label: "Contacté" }, { key: "s2", label: "Réponse obtenue" }]);
  assert.deepEqual(board.deals.map(deal => deal.id), ["1", "3"]);
  assert.deepEqual(readBoard({ cards: [{ id: "1", stageKey: "rdv_pose" }] }, { ref: "g1", kind: "gando", name: "N" }).deals.length, 1);
  assert.deepEqual(readBoard(null, { ref: "g1", kind: "gando", name: "N" }).stages, [...GANDO_STAGES]);
});

// ---------------------------------------------------------------------------
// Pipeline shown
// ---------------------------------------------------------------------------

test("the pipeline of the address is shown, else the first gando.pro one, else the first HubSpot one", () => {
  assert.equal(defaultPipeline(GROUPS, "h1").ref, "h1");
  assert.equal(defaultPipeline(GROUPS, "g2").ref, "g2");
  assert.equal(defaultPipeline(GROUPS, "").ref, "g1");
  assert.equal(defaultPipeline(GROUPS, "inconnu").ref, "g1");
  assert.equal(defaultPipeline(GROUPS, null).ref, "g1");
  assert.equal(defaultPipeline({ gando: [], hubspot: GROUPS.hubspot }, "").ref, "h1");
  assert.equal(defaultPipeline({ gando: [], hubspot: [] }, "g1"), null);
  assert.equal(findPipeline(GROUPS, "nope"), null);
});

// ---------------------------------------------------------------------------
// Columns and cards
// ---------------------------------------------------------------------------

test("the search filters the cards on the name of the company, without regard to case or accents", () => {
  const evasion = card({ companyName: "Camping-Car Évasion 35" });
  assert.equal(matchesSearch(evasion, "evasion"), true);
  assert.equal(matchesSearch(evasion, "  ÉVASION "), true);
  assert.equal(matchesSearch(evasion, "camping"), true);
  assert.equal(matchesSearch(evasion, "atlantic"), false);
  assert.equal(matchesSearch(evasion, ""), true);
  // The city and the owner do not count.
  assert.equal(matchesSearch(card({ city: "Nantes", ownerName: "Khoi" }), "nantes"), false);
  assert.equal(matchesSearch(card({ city: "Nantes", ownerName: "Khoi" }), "khoi"), false);
});

test("the cards go to the column of their stage, the count is the number of cards shown", () => {
  const deals = [
    card({ id: "1", stageKey: "rdv_pose", companyName: "Atlantic" }),
    card({ id: "2", stageKey: "rdv_pose", companyName: "Camping" }),
    card({ id: "3", stageKey: "caution_creee", companyName: "Loc 44" }),
    card({ id: "4", stageKey: "perdu", companyName: "Perdue" }),
    card({ id: "5", stageKey: "inconnue", companyName: "Inconnue" }),
  ];
  const columns = buildColumns(GANDO_STAGES, deals, "");
  assert.deepEqual(columns.map(column => [column.stage.label, column.cards.length]), [["RDV posé", 2], ["Démo / API testé", 0], ["Contrat signé", 0], ["Caution créée", 1]]);
  const filtered = buildColumns(GANDO_STAGES, deals, "camp");
  assert.deepEqual(filtered.map(column => column.cards.map(item => item.id)), [["2"], [], [], []]);
});

test("the next-action line is the first that applies", () => {
  const mention = { kind: "reschedule", label: "Rendez-vous à reprogrammer" };
  assert.deepEqual(cardAction(card({ mention, nextStep: "Rappeler", stageKey: STAGE_WON }), "gando"), mention);
  assert.deepEqual(cardAction(card({ mention: { kind: "confirm", label: "Rendez-vous à confirmer" } }), "gando"), { kind: "confirm", label: "Rendez-vous à confirmer" });
  assert.deepEqual(cardAction(card({ mention: { kind: "upcoming", label: "RDV mer. 16/12 à 11 h 00" } }), "hubspot"), { kind: "upcoming", label: "RDV mer. 16/12 à 11 h 00" });
  // « Gagné » : the Caution créée column (gando.pro key, or HubSpot label), before hs_next_step.
  assert.deepEqual(cardAction(card({ stageKey: STAGE_WON, nextStep: "Rappeler" }), "gando"), { kind: "won" });
  // HubSpot pipelines have their own stage keys: the column labelled « Caution créée » is the won one.
  assert.deepEqual(cardAction(card({ stageKey: "s6", nextStep: "Rappeler" }), "hubspot", { key: "s6", label: "Caution créée" }), { kind: "won" });
  assert.deepEqual(cardAction(card({ stageKey: "s3", nextStep: "Rappeler" }), "hubspot", { key: "s3", label: "Démo / API Testé" }), { kind: "next_step", label: "Rappeler" });
  assert.deepEqual(cardAction(card({ stageKey: STAGE_WON, nextStep: "Rappeler" }), "hubspot"), { kind: "next_step", label: "Rappeler" });
  assert.deepEqual(cardAction(card({ stageKey: "rdv_pose" }), "gando"), null);
  assert.deepEqual(cardAction(card({ nextStep: "Envoyer la proposition" }), "gando"), { kind: "next_step", label: "Envoyer la proposition" });
  assert.equal(cardAction(card(), "hubspot"), null);
});

test("the footer shows the initial of the owner, then the first name", () => {
  assert.equal(ownerFirstName("Khoi Nguyen"), "Khoi");
  assert.equal(ownerInitial("khoi Nguyen"), "K");
  assert.equal(ownerFirstName("  Bilayl "), "Bilayl");
  assert.equal(ownerInitial(""), "?");
  assert.equal(ownerFirstName(""), "");
});

test("the head of a column carries the tone of its stage", () => {
  assert.equal(stageTone({ key: "k", label: "Caution créée" }), "won");
  assert.equal(stageTone({ key: "k", label: "Pas intéréssé" }), "lost");
  assert.equal(stageTone({ key: "k", label: "Perdu" }), "lost");
  assert.equal(stageTone({ key: "k", label: "A contacter ultérieurement" }), "later");
  assert.equal(stageTone({ key: "k", label: "Contrat signé/Compte créé" }), "default");
  assert.equal(stageTone({ key: "k", label: "RDV posé" }), "default");
});

// ---------------------------------------------------------------------------
// Optimistic updates
// ---------------------------------------------------------------------------

test("moving a card changes its stage and nothing else, without touching the list it came from", () => {
  const deals = [card({ id: "1", offer: "Flex" }), card({ id: "2" })];
  const moved = moveCard(deals, "1", "demo_api_teste");
  assert.equal(moved[0].stageKey, "demo_api_teste");
  assert.deepEqual({ ...moved[0], stageKey: "rdv_pose" }, deals[0]);
  assert.equal(moved[1], deals[1]);
  assert.equal(deals[0].stageKey, "rdv_pose");
  // Back to where it was: the same card again.
  assert.deepEqual(moveCard(moved, "1", "rdv_pose"), deals);
  assert.deepEqual(moveCard(deals, "inconnu", "x"), deals);
});

test("a lost card leaves the list, a new offer changes the offer only", () => {
  const deals = [card({ id: "1" }), card({ id: "2" })];
  assert.deepEqual(removeCard(deals, "1").map(item => item.id), ["2"]);
  assert.equal(deals.length, 2);
  const withOffer = setCardOffer(deals, "2", "Swift");
  assert.equal(withOffer[1].offer, "Swift");
  assert.equal(withOffer[0], deals[0]);
  assert.deepEqual(setCardOffer(withOffer, "2", null), deals);
});

test("a loss lowers the count of the pipeline in the selector, never below zero", () => {
  const lower = adjustCount(GROUPS, "g1", -1);
  assert.equal(lower.gando[0].count, 6);
  assert.equal(lower.gando[1].count, 4);
  assert.equal(lower.hubspot[0].count, 23);
  assert.equal(GROUPS.gando[0].count, 7);
  assert.equal(adjustCount({ gando: [{ ref: "g", kind: "gando", name: "n", count: 0 }], hubspot: [] }, "g", -1).gando[0].count, 0);
});
