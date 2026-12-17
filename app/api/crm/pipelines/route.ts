import { NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { listPipelines } from "@/lib/crm/pipelines";
import { apiError } from "@/lib/hubspot";

// Les pipelines de transactions : ceux de gando.pro, puis les pipelines HubSpot affichés, chacun avec ses étapes.
export async function GET() {
  try {
    await requireCockpitAccess();
    return NextResponse.json(await listPipelines(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
