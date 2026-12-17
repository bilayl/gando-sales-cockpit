import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = readFileSync(new URL("../lib/crm/pipeline-rules.ts", import.meta.url), "utf8");
const { DEFAULT_STAGES, isStageSkipped, stagesForOffer } =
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
