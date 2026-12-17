// Règles de l'écran Transactions (components/transactions-board.tsx) : le kanban
// d'un pipeline, ses colonnes, ses cartes, les déplacements et la perte.
//
// Fonctions pures : pas de React, pas de fetch, pas d'horloge. Aucun calcul de
// date ici : les libellés de rendez-vous viennent des routes (TR-4).
//
// Les routes lues et écrites (TR-4) :
//   GET   /api/crm/pipelines                  les pipelines gando.pro et HubSpot, avec leur nombre de transactions
//   GET   /api/crm/pipelines/[ref]/deals      les étapes et les cartes d'un pipeline
//   POST  /api/crm/deals/[id]/stage           déplacement { stageKey }, perte { stageKey: "perdu", motif, detail }
//   PATCH /api/crm/deals/[id]                 offre { offre }
// Tout ce que l'on suppose de la forme de leurs réponses est lu à un seul endroit
// (readPipelineGroups, readBoard, readCard) : un écart avec la route réelle se
// corrige là et nulle part ailleurs.

import { DISCARD_REASONS, DISCARD_REASON_LABELS, type DiscardReason } from "./prospection";

// ---------------------------------------------------------------------------
// Types et constantes
// ---------------------------------------------------------------------------

export type PipelineKind = "gando" | "hubspot";

export type PipelineSummary = {
  ref: string;          // la référence de l'adresse (?pipeline=) et de la route des cartes
  kind: PipelineKind;
  name: string;
  count: number;        // nombre de transactions ouvertes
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

// « Loueurs Ouest · Bilayl · 7 »
export function pipelineLabel(pipeline: Pick<PipelineSummary, "name" | "count">): string {
  return `${pipeline.name} · ${pipeline.count}`;
}

// ---------------------------------------------------------------------------
// Ce que les routes répondent (la seule lecture de leur forme)
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = asText(value);
    if (text) return text;
  }
  return "";
}

function asCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

function kindOf(value: unknown): PipelineKind | null {
  const text = asText(value).toLowerCase();
  if (!text) return null;
  return text.includes("hubspot") ? "hubspot" : "gando";
}

function readPipelineSummary(raw: unknown, fallbackKind: PipelineKind | null): PipelineSummary | null {
  const record = asRecord(raw);
  if (!record) return null;
  const ref = firstText(record.ref, record.id, record.pipelineId, record.listId);
  const kind = kindOf(record.kind ?? record.type ?? record.source) ?? fallbackKind;
  if (!ref || !kind) return null;
  return {
    ref,
    kind,
    name: firstText(record.name, record.label) || ref,
    count: asCount(record.count ?? record.dealCount ?? record.total ?? record.deals),
  };
}

// Réponse de GET /api/crm/pipelines : { gando: [...], hubspot: [...] }, ou une liste
// (tableau ou { pipelines: [...] }) dont chaque pipeline dit s'il est « gando » ou « hubspot ».
export function readPipelineGroups(body: unknown): PipelineGroups {
  const record = asRecord(body);
  const groups: PipelineGroups = { gando: [], hubspot: [] };
  const add = (list: unknown, fallbackKind: PipelineKind | null) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const pipeline = readPipelineSummary(raw, fallbackKind);
      if (pipeline) groups[pipeline.kind].push(pipeline);
    }
  };
  if (record && (Array.isArray(record.gando) || Array.isArray(record.hubspot))) {
    add(record.gando, "gando");
    add(record.hubspot, "hubspot");
  } else {
    add(Array.isArray(body) ? body : record?.pipelines, null);
  }
  return groups;
}

function offerOf(value: unknown): Offer | null {
  const text = asText(value).toLowerCase();
  return OFFERS.find(offer => offer.toLowerCase() === text) ?? null;
}

function mentionKindOf(kind: unknown, label: string): MentionKind {
  const text = asText(kind).toLowerCase();
  if (text.includes("resched") || text.includes("reprogram")) return "reschedule";
  if (text.includes("confirm")) return "confirm";
  if (text.includes("upcoming") || text.includes("venir") || text === "rdv" || text === "meeting") return "upcoming";
  const lower = label.toLowerCase();
  if (lower.includes("reprogrammer")) return "reschedule";
  if (lower.includes("confirmer")) return "confirm";
  return "upcoming";
}

function readMention(value: unknown): TransactionCard["mention"] {
  if (typeof value === "string") {
    const label = value.trim();
    return label ? { kind: mentionKindOf("", label), label } : null;
  }
  const record = asRecord(value);
  if (!record) return null;
  const label = firstText(record.label, record.text);
  return label ? { kind: mentionKindOf(record.kind ?? record.type, label), label } : null;
}

// Une carte de GET /api/crm/pipelines/[ref]/deals (les champs à plat ou dans `company` / `owner`).
export function readCard(raw: unknown): TransactionCard | null {
  const record = asRecord(raw);
  if (!record) return null;
  const id = firstText(record.id, record.dealId);
  const stageKey = firstText(record.stageKey, record.stage, record.dealstage);
  if (!id || !stageKey) return null;
  const company = asRecord(record.company);
  const owner = asRecord(record.owner);
  return {
    id,
    stageKey,
    companyName: firstText(record.companyName, company?.name, record.name) || "Entreprise sans nom",
    city: firstText(record.city, record.companyCity, company?.city),
    offer: offerOf(record.offer ?? record.offre),
    mention: readMention(record.mention),
    nextStep: firstText(record.nextStep, record.hsNextStep, record.hs_next_step),
    ownerName: firstText(record.ownerName, owner?.name, [asText(owner?.firstName), asText(owner?.lastName)].filter(Boolean).join(" "), typeof record.owner === "string" ? record.owner : ""),
    hubspotUrl: firstText(record.hubspotUrl, record.hubspot_url) || null,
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
    if (!record) continue;
    const key = firstText(record.key, record.stageKey, record.id);
    if (key) stages.push({ key, label: firstText(record.label, record.name) || key });
  }
  return stages;
}

// Réponse de GET /api/crm/pipelines/[ref]/deals : { pipeline?, stages: [{ key, label }], deals: [...] }
// (les cartes peuvent aussi s'appeler `cards`).
export function readBoard(body: unknown, pipeline: Pick<PipelineSummary, "ref" | "kind" | "name">): PipelineBoard {
  const record = asRecord(body);
  const list = Array.isArray(body) ? body : Array.isArray(record?.deals) ? record.deals : Array.isArray(record?.cards) ? record.cards : [];
  const deals = list.map(readCard).filter((card): card is TransactionCard => card !== null);
  const routePipeline = asRecord(record?.pipeline);
  return {
    ref: pipeline.ref,
    kind: pipeline.kind,
    name: firstText(routePipeline?.name, routePipeline?.label) || pipeline.name,
    stages: stagesFor(pipeline.kind, readStages(record?.stages ?? routePipeline?.stages)),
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
  const apply = (list: PipelineSummary[]) => list.map(pipeline => (pipeline.ref === ref ? { ...pipeline, count: Math.max(0, pipeline.count + delta) } : pipeline));
  return { gando: apply(groups.gando), hubspot: apply(groups.hubspot) };
}
