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
  offerValue,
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

test("the selector shows « nom · nombre », or the name alone while the number is not known", () => {
  assert.equal(pipelineLabel({ name: "Loueurs Ouest · Bilayl", count: 7 }), "Loueurs Ouest · Bilayl · 7");
  assert.equal(pipelineLabel({ name: "Cible prio", count: 0 }), "Cible prio · 0");
  assert.equal(pipelineLabel({ name: "Cible prio", count: null }), "Cible prio");
});

test("the offer goes to the route in lower case, as the route answers it", () => {
  assert.deepEqual(OFFERS.map(offerValue), ["flex", "swift", "custom"]);
});

// ---------------------------------------------------------------------------
// What the routes answer
// ---------------------------------------------------------------------------

// The real answers of the routes (TR-4, on main).
const GANDO_VIEW = { ref: "f44a2fd1-c1a5", kind: "gando", id: "f44a2fd1-c1a5", name: "Loueurs Ouest · Bilayl", stages: [{ key: "rdv_pose", label: "RDV posé", kind: "open" }, { key: "perdu", label: "Perdu", kind: "lost" }] };
const HUBSPOT_VIEW = { ref: "hubspot:3954327765", kind: "hubspot", id: "3954327765", name: "Cible prio", stages: [{ key: "3954327766", label: "Contacté" }] };
const REAL_CARD = {
  id: "556437775549", stageKey: "rdv_pose", companyId: "481778488553", companyName: "Atlantic Location", city: "Nantes", offre: "swift",
  mention: { kind: "a_reprogrammer", label: "Rendez-vous à reprogrammer" }, nextStep: "RDV prévu le 22/12/2026 à 14:28", ownerName: "Khoi Nguyen",
  dealRoomHref: "/deal-room/556437775549", hubspotHref: "https://app.hubspot.com/contacts/147957432/record/0-3/556437775549",
};

test("the pipelines are read from the two groups of the route, by reference, without a number for now", () => {
  const groups = readPipelineGroups({ gando: [GANDO_VIEW], hubspot: [HUBSPOT_VIEW] });
  assert.deepEqual(groups.gando, [{ ref: "f44a2fd1-c1a5", kind: "gando", name: "Loueurs Ouest · Bilayl", count: null }]);
  assert.deepEqual(groups.hubspot, [{ ref: "hubspot:3954327765", kind: "hubspot", name: "Cible prio", count: null }]);
});

test("a number of deals is kept when the route gives one", () => {
  const groups = readPipelineGroups({ gando: [{ ...GANDO_VIEW, count: 7 }], hubspot: [{ ...HUBSPOT_VIEW, count: 0 }] });
  assert.equal(groups.gando[0].count, 7);
  assert.equal(groups.hubspot[0].count, 0);
  for (const bad of ["7", -1, Number.NaN, null]) assert.equal(readPipelineGroups({ gando: [{ ...GANDO_VIEW, count: bad }] }).gando[0].count, null, String(bad));
});

test("the group decides the kind: the variants once guessed are gone", () => {
  assert.deepEqual(readPipelineGroups([{ ref: "g1", kind: "gando", name: "A" }]), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ pipelines: [{ ref: "g1", kind: "gando", name: "A" }] }), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ gando: [{ id: "x", label: "no ref" }] }), { gando: [], hubspot: [] });
  assert.equal(readPipelineGroups({ hubspot: [{ ref: "h1", kind: "gando", name: "B" }] }).hubspot[0].kind, "hubspot");
});

test("nothing readable gives no pipeline", () => {
  assert.deepEqual(readPipelineGroups(null), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ error: "x" }), { gando: [], hubspot: [] });
  assert.deepEqual(readPipelineGroups({ gando: [{ name: "no ref" }, null, "x"], hubspot: "x" }), { gando: [], hubspot: [] });
});

test("a card of the route is read with its company, city, offer, mention, next step, owner and HubSpot link", () => {
  assert.deepEqual(readCard(REAL_CARD), {
    id: "556437775549", stageKey: "rdv_pose", companyName: "Atlantic Location", city: "Nantes", offer: "Swift",
    mention: { kind: "reschedule", label: "Rendez-vous à reprogrammer" }, nextStep: "RDV prévu le 22/12/2026 à 14:28", ownerName: "Khoi Nguyen",
    hubspotUrl: "https://app.hubspot.com/contacts/147957432/record/0-3/556437775549",
  });
});

test("the link to HubSpot is the hubspotHref of the route, nothing when it has none", () => {
  assert.equal(readCard({ ...REAL_CARD, hubspotHref: undefined }).hubspotUrl, null);
  assert.equal(readCard({ ...REAL_CARD, hubspotHref: "" }).hubspotUrl, null);
  // The name of the field before the route existed is not read any more.
  assert.equal(readCard({ ...REAL_CARD, hubspotHref: undefined, hubspotUrl: "https://example.com" }).hubspotUrl, null);
});

test("the offer of the route is flex, swift or custom in lower case; anything else is no offer", () => {
  assert.equal(readCard({ ...REAL_CARD, offre: "flex" }).offer, "Flex");
  assert.equal(readCard({ ...REAL_CARD, offre: "custom" }).offer, "Custom");
  assert.equal(readCard({ ...REAL_CARD, offre: null }).offer, null);
  for (const bad of ["Flex", "CUSTOM", "premium", "", 1, {}]) assert.equal(readCard({ ...REAL_CARD, offre: bad }).offer, null, JSON.stringify(bad));
  assert.equal(readCard({ ...REAL_CARD, offre: undefined, offer: "Swift" }).offer, null);
});

test("the three mentions of the route have their kind: planifie, a_reprogrammer, a_confirmer", () => {
  const mention = kind => readCard({ ...REAL_CARD, mention: { kind, label: "x" } }).mention;
  assert.deepEqual(mention("planifie"), { kind: "upcoming", label: "x" });
  assert.deepEqual(mention("a_reprogrammer"), { kind: "reschedule", label: "x" });
  assert.deepEqual(mention("a_confirmer"), { kind: "confirm", label: "x" });
  for (const bad of ["reschedule", "confirm", "upcoming", "toString", "", undefined]) assert.equal(mention(bad), null, String(bad));
  assert.equal(readCard({ ...REAL_CARD, mention: null }).mention, null);
  assert.equal(readCard({ ...REAL_CARD, mention: { kind: "planifie", label: "  " } }).mention, null);
  assert.equal(readCard({ ...REAL_CARD, mention: "Rendez-vous à confirmer" }).mention, null);
});

test("a card without id or stage is not a card, and an unnamed company gets a name", () => {
  assert.equal(readCard({ stageKey: "a" }), null);
  assert.equal(readCard({ id: "1" }), null);
  assert.equal(readCard({ id: 1, stageKey: "a" }), null);
  assert.equal(readCard(null), null);
  assert.equal(readCard("x"), null);
  assert.equal(readCard({ id: "1", stageKey: "a", companyName: "" }).companyName, "Entreprise sans nom");
});

test("a gando.pro board keeps the 4 columns of the template, a HubSpot board the stages of HubSpot in its order", () => {
  assert.deepEqual(stagesFor("gando", []), [...GANDO_STAGES]);
  assert.deepEqual(stagesFor("gando", [{ key: "rdv_pose", label: "RDV posé" }, { key: "perdu", label: "Perdu" }]).map(stage => stage.key), ["rdv_pose"]);
  const hubspot = [{ key: "s1", label: "Contacté" }, { key: "s2", label: "Réponse obtenue" }, { key: "s9", label: "A contacter ultérieurement" }];
  assert.deepEqual(stagesFor("hubspot", hubspot), hubspot);
  assert.deepEqual(stagesFor("hubspot", []), []);
});

test("a board is read with its stages and its cards, as the route answers them", () => {
  const board = readBoard({
    stages: [{ key: "s1", label: "Contacté" }, { key: "s2", label: "Réponse obtenue" }],
    deals: [{ id: "1", stageKey: "s1", companyName: "Azur Loc" }, { id: "2" }, { id: "3", stageKey: "s2", companyName: "Alsace Rent" }],
    truncated: false,
  }, { ref: "hubspot:3954327765", kind: "hubspot", name: "Cible prio" });
  assert.equal(board.ref, "hubspot:3954327765");
  assert.equal(board.name, "Cible prio");
  assert.deepEqual(board.stages, [{ key: "s1", label: "Contacté" }, { key: "s2", label: "Réponse obtenue" }]);
  assert.deepEqual(board.deals.map(deal => deal.id), ["1", "3"]);
  assert.equal(readBoard(null, { ref: "g1", kind: "gando", name: "N" }).deals.length, 0);
  assert.deepEqual(readBoard(null, { ref: "g1", kind: "gando", name: "N" }).stages, [...GANDO_STAGES]);
});

test("the cards of a board are the « deals » of the route, not « cards », and its stages are not read from elsewhere", () => {
  const pipeline = { ref: "g1", kind: "gando", name: "N" };
  assert.equal(readBoard({ cards: [{ id: "1", stageKey: "rdv_pose" }] }, pipeline).deals.length, 0);
  assert.equal(readBoard([{ id: "1", stageKey: "rdv_pose" }], pipeline).deals.length, 0);
  assert.deepEqual(readBoard({ stages: [{ id: "s1", name: "Contacté" }] }, { ref: "h1", kind: "hubspot", name: "N" }).stages, []);
  assert.deepEqual(readBoard({ pipeline: { stages: [{ key: "s1", label: "A" }] } }, { ref: "h1", kind: "hubspot", name: "N" }).stages, []);
});

test("a real gando.pro board: the « perdu » stage of the route is not a column, the others keep the labels of the template", () => {
  const board = readBoard({
    stages: [
      { key: "rdv_pose", label: "RDV posé", kind: "open" }, { key: "demo_api_teste", label: "Démo / API testé", kind: "open" },
      { key: "contrat_signe", label: "Contrat signé", kind: "open", skippedForOffers: ["flex"] }, { key: "caution_creee", label: "Caution créée", kind: "won" },
      { key: "perdu", label: "Perdu", kind: "lost" },
    ],
    deals: [REAL_CARD],
  }, { ref: "f44a2fd1-c1a5", kind: "gando", name: "Loueurs Ouest · Bilayl" });
  assert.deepEqual(board.stages, [...GANDO_STAGES]);
  assert.equal(board.deals.length, 1);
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
  // A number that is not known stays unknown: a loss never turns it into 0 or -1.
  assert.equal(adjustCount({ gando: [{ ref: "g", kind: "gando", name: "n", count: null }], hubspot: [] }, "g", -1).gando[0].count, null);
});
