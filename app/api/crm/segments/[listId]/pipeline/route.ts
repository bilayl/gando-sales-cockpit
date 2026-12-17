import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { ensureSegmentPipeline } from "@/lib/crm/pipelines";
import { apiError } from "@/lib/hubspot";

// Le pipeline d'un segment : créé sur le gabarit commun au premier démarrage de session, puis
// simplement renvoyé. Sans danger si deux démarrages arrivent en même temps.
export async function POST(request: NextRequest, { params }: { params: Promise<{ listId: string }> }) {
  try {
    const access = await requireCockpitAccess();
    const { listId } = await params;
    // Un segment est une liste HubSpot : son identifiant est numérique.
    if (!/^\d+$/.test(listId)) {
      return NextResponse.json({ error: "Identifiant de segment invalide." }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ error: "Le nom du segment est obligatoire." }, { status: 400 });
    }

    const pipeline = await ensureSegmentPipeline(listId, name, access.email);
    return NextResponse.json(
      { pipeline: { id: pipeline.id, name: pipeline.name, stages: pipeline.stages } },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
