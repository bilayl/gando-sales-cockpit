import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { listPipelineDeals } from "@/lib/crm/deals";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

// Les étapes et les transactions d'un pipeline, pour le kanban. ref : l'identifiant d'un pipeline
// gando.pro, ou « hubspot:<identifiant> ».
export async function GET(_request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  try {
    await requireCockpitAccess();
    const { ref } = await params;
    let decoded = ref;
    try { decoded = decodeURIComponent(ref); } catch { /* déjà décodé */ }
    return NextResponse.json(await listPipelineDeals(decoded), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
