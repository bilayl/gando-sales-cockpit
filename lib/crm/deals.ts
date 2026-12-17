import "server-only";

import { resolveCockpitTaskAssignee } from "@/lib/cockpit-task-assignment";
import {
  DEFAULT_STAGES,
  canChangeOffer,
  canMove,
  formatMeetingLabel,
  formatNextStep,
  meetingMention,
  technicalStage,
  type Offer,
  type PipelineStage,
} from "@/lib/crm/pipeline-rules";
import {
  DISPLAYED_HUBSPOT_PIPELINE_IDS,
  HUBSPOT_REF_PREFIX,
  assertGandoReady,
  dealError,
  getGandoPipeline,
  type GandoPipeline,
  type PipelineStageView,
  type TechnicalPipeline,
} from "@/lib/crm/pipelines";
import { DISCARD_REASONS, DISCARD_REASON_LABELS, type DiscardReason } from "@/lib/crm/prospection";
import {
  ASSOCIATION_TYPES,
  associateContactToDeal,
  createDeal,
  hubspotDealHref,
  moveHubspotDealStage,
  patchDealProperties,
  readCompanyDealIds,
  readCompanyNameAndCity,
  readDealContactIds,
  readDealPipelines,
  readDealsById,
  searchDealsInPipeline,
  type PipelineDeal,
} from "@/lib/hubspot/deals";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export const OFFERS: readonly Offer[] = ["flex", "swift", "custom"];

export function parseOffer(value: unknown): Offer | null {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (OFFERS as readonly string[]).includes(text) ? (text as Offer) : null;
}

// Les motifs de perte : ceux de l'epic 1, sauf « transaction_perdue » (qui n'aurait pas de sens ici).
export const LOST_REASONS: readonly DiscardReason[] = DISCARD_REASONS.filter(reason => reason !== "transaction_perdue");

// ---------------------------------------------------------------------------
// Types renvoyés aux routes
// ---------------------------------------------------------------------------

export type MentionView = { kind: "planifie" | "a_reprogrammer" | "a_confirmer"; label: string; at?: string };

export type DealCard = {
  id: string;
  stageKey: string;
  companyId: string | null;
  companyName: string;
  city: string;
  offre: Offer | null;
  mention: MentionView | null;
  nextStep: string;          // hs_next_step, "" si vide
  ownerName: string;         // "" si la transaction n'a pas de commercial
  dealRoomHref: string;
  hubspotHref: string | null;
};

export type PipelineBoard = {
  stages: PipelineStageView[];
  deals: DealCard[];
  truncated: boolean;        // vrai si HubSpot a plus de transactions que la limite de sa recherche
};

const MENTION_LABELS = {
  a_reprogrammer: "Rendez-vous à reprogrammer",
  a_confirmer: "Rendez-vous à confirmer",
} as const;

// Les champs de la transaction dont les règles ont besoin.
const DEAL_FIELDS = ["dealname", "pipeline", "dealstage", "gando_pipeline", "gando_etape", "offre"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Lecture : le kanban d'un pipeline
// ---------------------------------------------------------------------------

function toCard(deal: PipelineDeal, stageKey: string, portalId: number | null, now: Date): DealCard {
  const p = deal.properties;
  const mention = meetingMention({
    stageKey,
    createdAt: deal.createdAt,
    meetings: deal.meetings.map(meeting => ({ start: meeting.start, outcome: meeting.outcome })),
    now,
  });
  return {
    id: deal.id,
    stageKey,
    companyId: deal.company?.id ?? null,
    companyName: deal.company?.name || p.dealname || "",
    city: deal.company?.city ?? "",
    offre: parseOffer(p.offre),
    mention: !mention ? null
      : mention.kind === "planifie" ? { kind: "planifie", label: formatMeetingLabel(mention.at), at: mention.at }
      : { kind: mention.kind, label: MENTION_LABELS[mention.kind] },
    nextStep: (p.hs_next_step || "").trim(),
    ownerName: deal.ownerName ?? "",
    dealRoomHref: `/deal-room/${deal.id}`,
    hubspotHref: hubspotDealHref(portalId, deal.id),
  };
}

// ref : l'identifiant d'un pipeline gando.pro, ou « hubspot:<identifiant> ».
export async function listPipelineDeals(ref: string, now: Date = new Date()): Promise<PipelineBoard> {
  const technical = await assertGandoReady();

  if (ref.startsWith(HUBSPOT_REF_PREFIX)) {
    const id = ref.slice(HUBSPOT_REF_PREFIX.length);
    if (id === technical.pipelineId || !DISPLAYED_HUBSPOT_PIPELINE_IDS.includes(id)) throw dealError(404, "Pipeline introuvable.");
    const pipeline = (await readDealPipelines()).find(item => item.id === id);
    if (!pipeline) throw dealError(404, "Pipeline introuvable.");
    const { deals, portalId, truncated } = await searchDealsInPipeline({ pipelineId: id });
    return {
      stages: pipeline.stages.map(stage => ({ key: stage.id, label: stage.label })),
      deals: deals.map(deal => toCard(deal, deal.properties.dealstage || "", portalId, now)),
      truncated,
    };
  }

  const pipeline = UUID.test(ref) ? await getGandoPipeline(ref) : null;
  if (!pipeline) throw dealError(404, "Pipeline introuvable.");
  const { deals, portalId, truncated } = await searchDealsInPipeline({ pipelineId: technical.pipelineId, gandoPipelineId: pipeline.id });
  const lostKeys = new Set(pipeline.stages.filter(stage => stage.kind === "lost").map(stage => stage.key));
  return {
    stages: pipeline.stages.map(stage => ({ key: stage.key, label: stage.label, kind: stage.kind, ...(stage.skippedForOffers ? { skippedForOffers: stage.skippedForOffers } : {}) })),
    // Une transaction perdue n'est pas renvoyée.
    deals: deals
      .filter(deal => !lostKeys.has(deal.properties.gando_etape || "") && deal.properties.dealstage !== technical.stages.perdu)
      .map(deal => toCard(deal, deal.properties.gando_etape || "", portalId, now)),
    truncated,
  };
}

// ---------------------------------------------------------------------------
// Écriture : création d'une transaction gando.pro
// ---------------------------------------------------------------------------

// Deux appels pour la même entreprise et le même pipeline passent l'un après l'autre : le second
// retrouve la transaction du premier au lieu d'en créer une deuxième.
const locks = new Map<string, Promise<unknown>>();

function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  const tail = run.catch(() => undefined);
  locks.set(key, tail);
  void tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

async function ownerIdOf(actorEmail: string | undefined): Promise<string | null> {
  if (!actorEmail) return null;
  try {
    return (await resolveCockpitTaskAssignee(actorEmail))?.hubspotOwnerId ?? null;
  } catch (error) {
    console.error("Commercial de la transaction inconnu :", error);
    return null;
  }
}

const toIso = (value: string | null | undefined) => {
  if (!value) return null;
  const time = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

// Cache local deals : un upsert sur hubspot_id, de la même forme que syncDeals() (lib/sync.ts).
// Sans gravité s'il échoue : HubSpot fait foi et la synchronisation des 30 minutes le rattrape.
async function cacheDeal(deal: { id: string; properties?: Record<string, string | null | undefined>; updatedAt?: string }, companyId: string) {
  try {
    const admin = getSupabaseAdmin();
    const { data: company, error: companyError } = await admin.from("companies").select("id").eq("hubspot_id", companyId).maybeSingle();
    if (companyError) throw companyError;
    const p = deal.properties ?? {};
    const { error } = await admin.from("deals").upsert({
      hubspot_id: String(deal.id),
      company_id: company?.id ?? null,
      name: p.dealname ?? null,
      pipeline_id: p.pipeline ?? null,
      stage_id: p.dealstage ?? null,
      amount: p.amount ? Number(p.amount) : null,
      owner_hubspot_id: p.hubspot_owner_id ?? null,
      close_date: toIso(p.closedate),
      raw_data: deal,
      hubspot_updated_at: deal.updatedAt ?? null,
    }, { onConflict: "hubspot_id" });
    if (error) throw error;
  } catch (error) {
    console.error("Cache local des transactions non mis à jour :", error);
  }
}

export type CreateGandoDealInput = {
  companyId: string;
  contactId: string;
  pipelineId: string;
  startAt: string;
  actorEmail?: string;
};

// Une transaction gando.pro à l'étape RDV posé, liée à l'entreprise et au contact. Si l'entreprise a
// déjà une transaction ouverte dans ce pipeline, on la met à jour (prochain pas, contact) au lieu d'en créer une.
export function createGandoDeal(input: CreateGandoDealInput): Promise<{ dealId: string; created: boolean }> {
  return serialized(`${input.companyId}:${input.pipelineId}`, () => createGandoDealNow(input));
}

async function createGandoDealNow({ companyId, contactId, pipelineId, startAt, actorEmail }: CreateGandoDealInput) {
  const technical = await assertGandoReady();
  const pipeline = UUID.test(pipelineId) ? await getGandoPipeline(pipelineId) : null;
  if (!pipeline) throw dealError(404, "Pipeline introuvable.");
  const nextStep = formatNextStep(startAt);
  if (!nextStep) throw dealError(400, "startAt doit être une date valide.");

  // Les associations sont lues directement : l'index de recherche de HubSpot peut avoir du retard.
  const dealIds = await readCompanyDealIds(companyId);
  const existing = dealIds.length
    ? (await readDealsById(dealIds, DEAL_FIELDS)).find(deal => {
        const p = deal.properties || {};
        return p.pipeline === technical.pipelineId && p.dealstage === technical.stages.ouvert && p.gando_pipeline === pipeline.id;
      })
    : undefined;

  if (existing) {
    await patchDealProperties(existing.id, { hs_next_step: nextStep });
    if (!(await readDealContactIds(existing.id)).includes(contactId)) await associateContactToDeal(existing.id, contactId);
    return { dealId: String(existing.id), created: false };
  }

  const company = await readCompanyNameAndCity(companyId);
  if (!company) throw dealError(404, "Entreprise introuvable.");
  const ownerId = await ownerIdOf(actorEmail);
  const deal = await createDeal({
    dealname: company.name || `Entreprise ${companyId}`,
    pipeline: technical.pipelineId,
    dealstage: technical.stages.ouvert,
    gando_pipeline: pipeline.id,
    gando_etape: DEFAULT_STAGES[0].key,
    hs_next_step: nextStep,
    ...(ownerId ? { hubspot_owner_id: ownerId } : {}),
  }, [
    { id: companyId, associationTypeId: ASSOCIATION_TYPES.dealToCompany },
    { id: contactId, associationTypeId: ASSOCIATION_TYPES.dealToContactDefault },
  ]);
  await cacheDeal(deal, companyId);
  return { dealId: String(deal.id), created: true };
}

// ---------------------------------------------------------------------------
// Écriture : déplacement, perte, offre
// ---------------------------------------------------------------------------

type DealFields = Record<string, string | null | undefined>;

async function readDeal(id: string): Promise<{ id: string; properties: DealFields }> {
  const [deal] = await readDealsById([id], DEAL_FIELDS);
  if (!deal) throw dealError(404, "Transaction introuvable.");
  return { id: String(deal.id), properties: deal.properties || {} };
}

// Le pipeline gando.pro d'une transaction du pipeline technique, et son étape actuelle.
async function gandoContext(properties: DealFields, technical: TechnicalPipeline): Promise<{ pipeline: GandoPipeline; current: PipelineStage | null }> {
  const pipelineId = properties.gando_pipeline || "";
  const pipeline = UUID.test(pipelineId) ? await getGandoPipeline(pipelineId) : null;
  if (!pipeline) throw dealError(409, "Cette transaction n'est rattachée à aucun pipeline gando.pro.");
  // Une transaction fermée dans HubSpot (Gagné, Perdu) ne se déplace plus, même si gando_etape est resté en arrière.
  const closedKind = properties.dealstage === technical.stages.gagne ? "won" : properties.dealstage === technical.stages.perdu ? "lost" : null;
  const current = closedKind
    ? pipeline.stages.find(stage => stage.kind === closedKind) ?? { key: properties.gando_etape || "", label: "", kind: closedKind }
    : pipeline.stages.find(stage => stage.key === properties.gando_etape) ?? null;
  return { pipeline, current };
}

// Point d'appel des effets d'une transaction gagnée ou perdue sur la prospection : rempli par TR-8.
export type ClosedDeal = { id: string; pipelineId: string; stageKey: string; motif?: DiscardReason; detail?: string };

async function afterDealClosed(deal: ClosedDeal, kind: "won" | "lost"): Promise<void> {
  void deal;
  void kind;
}

export type MoveInput = { motif?: string; detail?: string; actorEmail?: string };

export async function moveDeal(id: string, stageKey: string, input: MoveInput = {}): Promise<{ ok: true }> {
  const technical = await assertGandoReady();
  const deal = await readDeal(id);
  const p = deal.properties;

  // Le pipeline technique ne passe jamais par le chemin HubSpot, et inversement.
  if (p.pipeline !== technical.pipelineId) {
    const pipeline = (await readDealPipelines()).find(item => item.id === p.pipeline);
    if (!pipeline) throw dealError(409, "Le pipeline de cette transaction est introuvable dans HubSpot.");
    if (!pipeline.stages.some(stage => stage.id === stageKey)) throw dealError(400, "Cette étape n'appartient pas au pipeline de la transaction.");
    await moveHubspotDealStage(id, stageKey);
    return { ok: true };
  }

  const { pipeline, current } = await gandoContext(p, technical);
  const to = pipeline.stages.find(stage => stage.key === stageKey);
  if (!to) throw dealError(400, "Étape inconnue pour ce pipeline.");
  if (!current) throw dealError(409, "L'étape actuelle de la transaction est inconnue.");
  const check = canMove({ from: current, to, offer: parseOffer(p.offre) });
  if (!check.ok) throw dealError(400, check.message);

  const patch: Record<string, string> = {
    gando_etape: to.key,
    dealstage: technical.stages[technicalStage(to)],
  };
  let motif: DiscardReason | undefined;
  let detail: string | undefined;
  if (to.kind === "lost") {
    motif = (LOST_REASONS as readonly string[]).includes(input.motif ?? "") ? (input.motif as DiscardReason) : undefined;
    if (!motif) throw dealError(400, "Un motif est obligatoire pour marquer une transaction comme perdue.");
    detail = input.detail?.trim() || undefined;
    patch.closed_lost_reason = detail ? `${DISCARD_REASON_LABELS[motif]} : ${detail}` : DISCARD_REASON_LABELS[motif];
  }

  await patchDealProperties(id, patch);
  if (to.kind !== "open") await afterDealClosed({ id, pipelineId: pipeline.id, stageKey: to.key, motif, detail }, to.kind);
  return { ok: true };
}

export async function setDealOffer(id: string, offre: string): Promise<{ ok: true }> {
  const offer = parseOffer(offre);
  if (!offer) throw dealError(400, "Offre inconnue : flex, swift ou custom.");
  const technical = await assertGandoReady();
  const deal = await readDeal(id);

  if (deal.properties.pipeline === technical.pipelineId) {
    const { current } = await gandoContext(deal.properties, technical);
    const check = canChangeOffer({ stage: current, offer });
    if (!check.ok) throw dealError(400, check.message);
  }
  await patchDealProperties(id, { offre: offer });
  return { ok: true };
}
