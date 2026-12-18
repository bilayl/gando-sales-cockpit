// Règles de l'écran Transactions (components/transactions-board.tsx) : le kanban
// d'un pipeline, ses colonnes, ses cartes, les déplacements et la perte.
//
// Fonctions pures : pas de React, pas de fetch, pas d'horloge. Aucun calcul de
// date ici : les libellés de rendez-vous viennent des routes (TR-4).
//
// Les routes lues et écrites (TR-4) :
//   GET   /api/crm/pipelines                  les pipelines gando.pro et HubSpot (sans nombre de transactions pour l'instant)
//   GET   /api/crm/pipelines/[ref]/deals      les étapes et les cartes d'un pipeline
//   POST  /api/crm/deals/[id]/stage           déplacement { stageKey }, perte { stageKey: "perdu", motif, detail }
//   PATCH /api/crm/deals/[id]                 offre { offre }
// La forme de leurs réponses est lue à un seul endroit (readPipelineGroups, readBoard,
// readCard), selon les routes réelles de TR-4.

import { DISCARD_REASONS, DISCARD_REASON_LABELS, type DiscardReason } from "./prospection";

// ---------------------------------------------------------------------------
// Types et constantes
// ---------------------------------------------------------------------------

export type PipelineKind = "gando" | "hubspot";

export type PipelineSummary = {
  ref: string;          // la référence de l'adresse (?pipeline=) et de la route des cartes
  kind: PipelineKind;
  name: string;
  count: number | null; // nombre de transactions ; null tant que la route ne le donne pas : le sélecteur n'affiche alors que le nom
};

export type PipelineGroups = { gando: PipelineSummary[]; hubspot: PipelineSummary[] };

export type StageColumn = { key: string; label: string };

export const OFFERS = ["Flex", "Swift", "Custom"] as const;
export type Offer = (typeof OFFERS)[number];

// « reschedule » : rendez-vous à reprogrammer ; « confirm » : à confirmer ; « upcoming » : rendez-vous à venir.
export type MentionKind = "reschedule" | "confirm" | "upcoming";

export type TransactionCard = {
  id: string;
  stageKey: string;
  companyName: string;
  city: string;
  offer: Offer | null;
  mention: { kind: MentionKind; label: string } | null;
  nextStep: string;          // hs_next_step, "" si vide
  ownerName: string;         // "" si la transaction n'a pas de commercial
  hubspotUrl: string | null; // fiche de la transaction dans HubSpot
};

export type PipelineBoard = {
  ref: string;
  kind: PipelineKind;
  name: string;
  stages: StageColumn[];
  deals: TransactionCard[];
};

// Les 4 colonnes d'un pipeline gando.pro. Une transaction perdue n'a pas de colonne :
// elle disparaît du kanban.
export const STAGE_LOST = "perdu";
export const STAGE_WON = "caution_creee";
export const GANDO_STAGES: readonly StageColumn[] = [
  { key: "rdv_pose", label: "RDV posé" },
  { key: "demo_api_teste", label: "Démo / API testé" },
  { key: "contrat_signe", label: "Contrat signé" },
  { key: STAGE_WON, label: "Caution créée" },
];

// Les motifs de la fenêtre « Marquer comme perdue » : ceux de l'écart, sauf « Transaction perdue »
// (qui n'aurait pas de sens ici).
export const LOST_REASONS: ReadonlyArray<{ value: DiscardReason; label: string }> = DISCARD_REASONS
  .filter(reason => reason !== "transaction_perdue")
  .map(reason => ({ value: reason, label: DISCARD_REASON_LABELS[reason] }));

export const LOST_INFO = "L’entreprise passe en Écarté dans la prospection.";

export function lostConfirmation(companyName: string): string {
  return `Transaction perdue. ${companyName || "L’entreprise"} passe en Écarté.`;
}

// « Loueurs Ouest · Bilayl · 7 », ou le nom seul quand le nombre n'est pas connu.
export function pipelineLabel(pipeline: Pick<PipelineSummary, "name" | "count">): string {
  return pipeline.count === null ? pipeline.name : `${pipeline.name} · ${pipeline.count}`;
}

// L'offre telle que la route l'attend et la renvoie : en minuscules (flex, swift, custom).
export function offerValue(offer: Offer): string {
  return offer.toLowerCase();
}

// ---------------------------------------------------------------------------
// Ce que les routes répondent (la seule lecture de leur forme)
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readPipelineSummary(raw: unknown, kind: PipelineKind): PipelineSummary | null {
  const record = asRecord(raw);
  const ref = asText(record?.ref);
  if (!record || !ref) return null;
  const count = typeof record.count === "number" && Number.isFinite(record.count) && record.count >= 0 ? Math.floor(record.count) : null;
  return { ref, kind, name: asText(record.name) || ref, count };
}

// Réponse de GET /api/crm/pipelines : { gando: [{ ref, kind, id, name, stages }], hubspot: [...] }.
// `ref` : l'identifiant du pipeline gando.pro, ou « hubspot:<identifiant> ».
export function readPipelineGroups(body: unknown): PipelineGroups {
  const record = asRecord(body);
  const read = (list: unknown, kind: PipelineKind) =>
    Array.isArray(list) ? list.map(item => readPipelineSummary(item, kind)).filter((item): item is PipelineSummary => item !== null) : [];
  return { gando: read(record?.gando, "gando"), hubspot: read(record?.hubspot, "hubspot") };
}

// L'offre de la route : flex, swift ou custom, en minuscules.
function offerOf(value: unknown): Offer | null {
  const text = asText(value);
  return OFFERS.find(offer => offerValue(offer) === text) ?? null;
}

// La mention d'une carte : { kind: "planifie" | "a_reprogrammer" | "a_confirmer", label }.
function readMention(value: unknown): TransactionCard["mention"] {
  const record = asRecord(value);
  const label = asText(record?.label);
  const kind = record?.kind === "a_reprogrammer" ? "reschedule" : record?.kind === "a_confirmer" ? "confirm" : record?.kind === "planifie" ? "upcoming" : null;
  return kind && label ? { kind, label } : null;
}

// Une carte de GET /api/crm/pipelines/[ref]/deals :
// { id, stageKey, companyName, city, offre, mention, nextStep, ownerName, hubspotHref, … }.
export function readCard(raw: unknown): TransactionCard | null {
  const record = asRecord(raw);
  const id = asText(record?.id);
  const stageKey = asText(record?.stageKey);
  if (!record || !id || !stageKey) return null;
  return {
    id,
    stageKey,
    companyName: asText(record.companyName) || "Entreprise sans nom",
    city: asText(record.city),
    offer: offerOf(record.offre),
    mention: readMention(record.mention),
    nextStep: asText(record.nextStep),
    ownerName: asText(record.ownerName),
    hubspotUrl: asText(record.hubspotHref) || null,
  };
}

// Les colonnes d'un pipeline. gando.pro : les 4 du gabarit (une étape « perdu » de la route
// n'est jamais une colonne). HubSpot : toutes les étapes de la route, dans son ordre et avec ses libellés.
export function stagesFor(kind: PipelineKind, routeStages: StageColumn[]): StageColumn[] {
  if (kind === "hubspot") return routeStages;
  // Pipelines gando.pro : les libellés du gabarit (ceux de la maquette) priment sur ceux de la route.
  const known = routeStages
    .filter(stage => stage.key !== STAGE_LOST)
    .map(stage => GANDO_STAGES.find(template => template.key === stage.key) ?? stage);
  return known.length > 0 ? known : [...GANDO_STAGES];
}

function readStages(value: unknown): StageColumn[] {
  if (!Array.isArray(value)) return [];
  const stages: StageColumn[] = [];
  for (const raw of value) {
    const record = asRecord(raw);
    const key = asText(record?.key);
    if (key) stages.push({ key, label: asText(record?.label) || key });
  }
  return stages;
}

// Réponse de GET /api/crm/pipelines/[ref]/deals : { stages: [{ key, label, … }], deals: [...], truncated }.
// gando.pro : `key` est la clé d'étape ; HubSpot : l'identifiant de l'étape.
export function readBoard(body: unknown, pipeline: Pick<PipelineSummary, "ref" | "kind" | "name">): PipelineBoard {
  const record = asRecord(body);
  const list = Array.isArray(record?.deals) ? record.deals : [];
  const deals = list.map(readCard).filter((card): card is TransactionCard => card !== null);
  return {
    ref: pipeline.ref,
    kind: pipeline.kind,
    name: pipeline.name,
    stages: stagesFor(pipeline.kind, readStages(record?.stages)),
    deals,
  };
}

// ---------------------------------------------------------------------------
// Pipeline affiché
// ---------------------------------------------------------------------------

export function findPipeline(groups: PipelineGroups, ref: string | null | undefined): PipelineSummary | null {
  if (!ref) return null;
  return [...groups.gando, ...groups.hubspot].find(pipeline => pipeline.ref === ref) ?? null;
}

// Celui de l'adresse s'il existe, sinon le premier pipeline gando.pro, sinon le premier pipeline HubSpot.
export function defaultPipeline(groups: PipelineGroups, requested: string | null | undefined): PipelineSummary | null {
  return findPipeline(groups, requested) ?? groups.gando[0] ?? groups.hubspot[0] ?? null;
}

// ---------------------------------------------------------------------------
// Colonnes et cartes
// ---------------------------------------------------------------------------

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

// La recherche filtre sur le nom de l'entreprise, sans tenir compte des accents ni de la casse.
export function matchesSearch(card: TransactionCard, query: string): boolean {
  const needle = normalize(query);
  return !needle || normalize(card.companyName).includes(needle);
}

// L'icône et la teinte de l'en-tête d'une colonne : gagnée (Caution créée), perdue (Pas intéréssé, Perdu),
// reportée (A contacter ultérieurement), sinon une pastille. Lue sur le libellé de l'étape, car HubSpot
// n'a pas de clé commune pour ces étapes.
export type StageTone = "won" | "lost" | "later" | "default";

export function stageTone(stage: StageColumn): StageTone {
  const label = normalize(stage.label);
  if (label.includes("caution creee")) return "won";
  if (label.includes("pas interess") || label.includes("perdu")) return "lost";
  if (label.includes("ulterieur")) return "later";
  return "default";
}

export type BoardColumn = { stage: StageColumn; cards: TransactionCard[] };

export function buildColumns(stages: readonly StageColumn[], deals: readonly TransactionCard[], query: string): BoardColumn[] {
  const columns = stages.map(stage => ({ stage, cards: [] as TransactionCard[] }));
  const byKey = new Map(columns.map(column => [column.stage.key, column]));
  for (const card of deals) {
    if (matchesSearch(card, query)) byKey.get(card.stageKey)?.cards.push(card);
  }
  return columns;
}

// La ligne de prochaine action : la première qui s'applique.
//   rendez-vous à reprogrammer, rendez-vous à confirmer, rendez-vous à venir,
//   « Gagné » (colonne Caution créée d'un pipeline gando.pro), hs_next_step, sinon rien.
export type CardAction =
  | { kind: MentionKind; label: string }
  | { kind: "won" }
  | { kind: "next_step"; label: string };

// « Gagné » : colonne « Caution créée ». Dans un pipeline gando.pro c'est la clé d'étape ; dans un pipeline
// HubSpot (clés propres à HubSpot), la colonne dont le libellé est « Caution créée » (maquette « pipeline HubSpot »).
export function cardAction(card: TransactionCard, pipelineKind: PipelineKind, stage?: StageColumn): CardAction | null {
  if (card.mention) return card.mention;
  const won = pipelineKind === "gando" ? card.stageKey === STAGE_WON : stage !== undefined && stageTone(stage) === "won";
  if (won) return { kind: "won" };
  if (card.nextStep) return { kind: "next_step", label: card.nextStep };
  return null;
}

export function ownerFirstName(ownerName: string): string {
  return ownerName.trim().split(/\s+/)[0] ?? "";
}

export function ownerInitial(ownerName: string): string {
  const first = ownerFirstName(ownerName);
  return first ? first.charAt(0).toUpperCase() : "?";
}

// ---------------------------------------------------------------------------
// Mises à jour optimistes
// ---------------------------------------------------------------------------

export function moveCard(deals: readonly TransactionCard[], id: string, stageKey: string): TransactionCard[] {
  return deals.map(card => (card.id === id ? { ...card, stageKey } : card));
}

export function removeCard(deals: readonly TransactionCard[], id: string): TransactionCard[] {
  return deals.filter(card => card.id !== id);
}

export function setCardOffer(deals: readonly TransactionCard[], id: string, offer: Offer | null): TransactionCard[] {
  return deals.map(card => (card.id === id ? { ...card, offer } : card));
}

// Le nombre de transactions d'un pipeline dans le sélecteur (une perte le fait baisser de 1).
export function adjustCount(groups: PipelineGroups, ref: string, delta: number): PipelineGroups {
  const apply = (list: PipelineSummary[]) =>
    list.map(pipeline => (pipeline.ref === ref && pipeline.count !== null ? { ...pipeline, count: Math.max(0, pipeline.count + delta) } : pipeline));
  return { gando: apply(groups.gando), hubspot: apply(groups.hubspot) };
}
