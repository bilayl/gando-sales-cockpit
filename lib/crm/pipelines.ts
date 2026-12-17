import "server-only";

import { DEFAULT_STAGES, type PipelineStage } from "@/lib/crm/pipeline-rules";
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
