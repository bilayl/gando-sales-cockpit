import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { parseOffer, setDealOffer } from "@/lib/crm/deals";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

// Change l'offre d'une transaction : { offre: "flex" | "swift" | "custom" }.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCockpitAccess();
    const { id } = await params;
    if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Identifiant de transaction invalide." }, { status: 400 });

    const body = await request.json().catch(() => null);
    // Valeur exacte : flex, swift ou custom (« Flex » est refusé, comme dans HubSpot).
    if (typeof body?.offre !== "string" || !parseOffer(body.offre) || body.offre !== body.offre.toLowerCase()) {
      return NextResponse.json({ error: "offre doit valoir flex, swift ou custom." }, { status: 400 });
    }
    await setDealOffer(id, body.offre);
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
