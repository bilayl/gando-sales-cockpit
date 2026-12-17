import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { moveDeal } from "@/lib/crm/deals";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

// Déplace une transaction d'étape : { stageKey }, ou { stageKey: "perdu", motif, detail? } pour la perdre.
// Un déplacement refusé par les règles répond 400 avec le message de la règle.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireCockpitAccess();
    const { id } = await params;
    if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Identifiant de transaction invalide." }, { status: 400 });

    const body = await request.json().catch(() => null);
    const stageKey = typeof body?.stageKey === "string" ? body.stageKey.trim() : "";
    if (!stageKey) return NextResponse.json({ error: "stageKey est obligatoire." }, { status: 400 });

    await moveDeal(id, stageKey, {
      motif: typeof body?.motif === "string" ? body.motif : undefined,
      detail: typeof body?.detail === "string" ? body.detail : undefined,
      actorEmail: access.email,
    });
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
