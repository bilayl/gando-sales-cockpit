// Gabarit commun des pipelines de transactions de gando.pro.
// Fichier sans aucun import, pour être testé directement (tests/pipeline-rules.test.mjs).

export type Offer = "flex" | "swift" | "custom";

// open : étape ordinaire · won : étape gagnée (une seule) · lost : étape perdue (une seule,
// accessible depuis toute étape).
export type StageKind = "open" | "won" | "lost";

export type PipelineStage = {
  key: string;
  label: string;
  kind: StageKind;
  // Offres pour lesquelles l'étape est sautée.
  skippedForOffers?: Offer[];
};

export const DEFAULT_STAGES: readonly PipelineStage[] = [
  { key: "rdv_pose", label: "RDV posé", kind: "open" },
  { key: "demo_api_teste", label: "Démo / API testé", kind: "open" },
  { key: "contrat_signe", label: "Contrat signé", kind: "open", skippedForOffers: ["flex"] },
  { key: "caution_creee", label: "Caution créée", kind: "won" },
  { key: "perdu", label: "Perdu", kind: "lost" },
];

export function isStageSkipped(stage: PipelineStage, offer: Offer): boolean {
  return stage.skippedForOffers?.includes(offer) ?? false;
}

// Les étapes qu'une transaction de cette offre traverse, dans l'ordre.
export function stagesForOffer(stages: readonly PipelineStage[], offer: Offer): PipelineStage[] {
  return stages.filter(stage => !isStageSkipped(stage, offer));
}
