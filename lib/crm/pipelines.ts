import "server-only";

import { DEFAULT_STAGES, type Offer, type PipelineStage, type StageKind, type TechnicalStage } from "@/lib/crm/pipeline-rules";
import { readDealPipelines, readDealPropertyNames } from "@/lib/hubspot/deals";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export type GandoPipeline = {
  id: string;
  name: string;
  segmentListId: string | null;
  stages: PipelineStage[];
};

type PipelineRow = {
  id: string;
  name: string;
  segment_list_id: string | null;
  stages: PipelineStage[];
};

const COLUMNS = "id,name,segment_list_id,stages";

function toPipeline(row: PipelineRow): GandoPipeline {
  return { id: row.id, name: row.name, segmentListId: row.segment_list_id, stages: row.stages };
}

/**
 * Le pipeline d'un segment, créé sur le gabarit commun s'il n'existe pas encore.
 *
 * Sans danger si deux appels arrivent en même temps : l'insertion ignore le conflit sur
 * `segment_list_id` (unique), puis on relit la ligne qui a gagné. La ligne `crm_segments` est
 * créée si elle manque ; si elle existe déjà sans pipeline, seul `pipeline_id` est rempli.
 * `visible` et `sort_order` ne sont jamais lus ni écrits ici.
 */
export async function ensureSegmentPipeline(listId: string, name: string, actorEmail?: string): Promise<GandoPipeline> {
  const supabase = getSupabaseAdmin();

  const { error: insertError } = await supabase.from("crm_pipelines").upsert(
    {
      name,
      origin: "gando",
      segment_list_id: listId,
      stages: DEFAULT_STAGES,
      created_by_email: actorEmail || null,
    },
    { onConflict: "segment_list_id", ignoreDuplicates: true },
  );
  if (insertError) throw insertError;

  const { data, error: readError } = await supabase
    .from("crm_pipelines")
    .select(COLUMNS)
    .eq("segment_list_id", listId)
    .maybeSingle();
  if (readError) throw readError;
  if (!data) throw new Error("Le pipeline du segment est introuvable après sa création.");
  const pipeline = toPipeline(data as PipelineRow);

  const { error: linkError } = await supabase
    .from("crm_segments")
    .upsert({ list_id: listId, pipeline_id: pipeline.id }, { onConflict: "list_id", ignoreDuplicates: true });
  if (linkError) throw linkError;

  const { error: fillError } = await supabase
    .from("crm_segments")
    .update({ pipeline_id: pipeline.id, updated_at: new Date().toISOString() })
    .eq("list_id", listId)
    .is("pipeline_id", null);
  if (fillError) throw fillError;

  return pipeline;
}

export async function getGandoPipeline(id: string): Promise<GandoPipeline | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("crm_pipelines")
    .select(COLUMNS)
    .eq("origin", "gando")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? toPipeline(data as PipelineRow) : null;
}

export async function listGandoPipelines(): Promise<GandoPipeline[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("crm_pipelines")
    .select(COLUMNS)
    .eq("origin", "gando")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data as PipelineRow[] | null ?? []).map(toPipeline);
}

// ---------------------------------------------------------------------------
// Liste des pipelines (gando.pro et HubSpot) et pipeline technique
// ---------------------------------------------------------------------------

export function dealError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

// Les pipelines HubSpot affichés dans l'écran Transactions : ceux de la maquette, identifiants relevés
// le 15/12/2026 (Cible prio, ERP/MARKETPLACE, Loueurs matériels événementiel, Entreprise FLEETEE,
// Entreprise RODEEO, Entreprise TEORI). La liste définitive est confirmée dans TR-1.
export const DISPLAYED_HUBSPOT_PIPELINE_IDS: readonly string[] = [
  "3954327765", "3665423554", "3822091486", "4004249799", "4022315257", "4022316240",
];

export type PipelineStageView = { key: string; label: string; kind?: StageKind; skippedForOffers?: Offer[] };
export type PipelineView = {
  ref: string;            // gando.pro : l'identifiant du pipeline ; HubSpot : « hubspot:<identifiant> »
  kind: "gando" | "hubspot";
  id: string;
  name: string;
  stages: PipelineStageView[];
};

export const HUBSPOT_REF_PREFIX = "hubspot:";

const TECHNICAL_PIPELINE_LABEL = "gando.pro";
const TECHNICAL_STAGE_LABELS: Record<TechnicalStage, string> = { ouvert: "ouvert", gagne: "gagne", perdu: "perdu" };
const REQUIRED_DEAL_FIELDS = ["gando_pipeline", "gando_etape", "offre"] as const;
const CACHE_MS = 10 * 60 * 1000;

export type TechnicalPipeline = { pipelineId: string; stages: Record<TechnicalStage, string> };

const normalizeLabel = (label: string) => label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

let technicalCache: { value: TechnicalPipeline; at: number } | null = null;
let fieldsCheckedAt: number | null = null;

// Le pipeline technique de gando.pro dans HubSpot (créé dans TR-1, GAN-2018) et ses étapes
// Ouvert, Gagné, Perdu, retrouvés par leur libellé. Gardé en mémoire (comme les champs de
// transaction) ; absent, ce n'est jamais mis en cache et le code ne le crée pas.
export async function getTechnicalPipeline(): Promise<TechnicalPipeline> {
  if (technicalCache && Date.now() - technicalCache.at < CACHE_MS) return technicalCache.value;
  const pipeline = (await readDealPipelines()).find(item => normalizeLabel(item.label) === TECHNICAL_PIPELINE_LABEL);
  if (!pipeline) throw dealError(503, "Pipeline HubSpot « gando.pro » introuvable. Voir GAN-2018.");
  const stages = {} as Record<TechnicalStage, string>;
  for (const key of Object.keys(TECHNICAL_STAGE_LABELS) as TechnicalStage[]) {
    const stage = pipeline.stages.find(item => normalizeLabel(item.label) === TECHNICAL_STAGE_LABELS[key]);
    if (!stage) throw dealError(503, `Étape HubSpot « ${key === "gagne" ? "Gagné" : key === "perdu" ? "Perdu" : "Ouvert"} » introuvable dans le pipeline « gando.pro ». Voir GAN-2018.`);
    stages[key] = stage.id;
  }
  technicalCache = { value: { pipelineId: pipeline.id, stages }, at: Date.now() };
  return technicalCache.value;
}

// Les champs de transaction de gando.pro (gando_pipeline, gando_etape, offre). Le code ne les crée jamais.
async function assertDealFields() {
  if (fieldsCheckedAt && Date.now() - fieldsCheckedAt < CACHE_MS) return;
  const available = await readDealPropertyNames();
  const missing = REQUIRED_DEAL_FIELDS.find(name => !available.has(name));
  if (missing) throw dealError(503, `Champ HubSpot manquant : ${missing}. Voir GAN-2018.`);
  fieldsCheckedAt = Date.now();
}

// À appeler avant toute lecture ou écriture de transactions : 503 tant que TR-1 n'est pas en place.
export async function assertGandoReady(): Promise<TechnicalPipeline> {
  const technical = await getTechnicalPipeline();
  await assertDealFields();
  return technical;
}

// Les pipelines de gando.pro (table crm_pipelines), puis les pipelines HubSpot affichés, sans le
// pipeline technique, chacun avec ses étapes dans l'ordre.
export async function listPipelines(): Promise<{ gando: PipelineView[]; hubspot: PipelineView[] }> {
  const technical = await assertGandoReady();
  const [gandoPipelines, hubspotPipelines] = await Promise.all([listGandoPipelines(), readDealPipelines()]);
  return {
    gando: gandoPipelines.map(pipeline => ({
      ref: pipeline.id,
      kind: "gando" as const,
      id: pipeline.id,
      name: pipeline.name,
      stages: pipeline.stages.map(stage => ({ key: stage.key, label: stage.label, kind: stage.kind, ...(stage.skippedForOffers ? { skippedForOffers: stage.skippedForOffers } : {}) })),
    })),
    hubspot: hubspotPipelines
      .filter(pipeline => pipeline.id !== technical.pipelineId && DISPLAYED_HUBSPOT_PIPELINE_IDS.includes(pipeline.id))
      .map(pipeline => ({
        ref: `${HUBSPOT_REF_PREFIX}${pipeline.id}`,
        kind: "hubspot" as const,
        id: pipeline.id,
        name: pipeline.label,
        stages: pipeline.stages.map(stage => ({ key: stage.id, label: stage.label })),
      })),
  };
}
