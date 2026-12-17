import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { createGandoDeal } from "@/lib/crm/deals";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hubspotId(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
  return /^\d+$/.test(text) ? text : "";
}

// Crée la transaction d'un rendez-vous posé (étape RDV posé du pipeline gando.pro), ou met à jour celle
// que l'entreprise a déjà dans ce pipeline : jamais deux transactions ouvertes.
export async function POST(request: NextRequest) {
  try {
    const access = await requireCockpitAccess();
    const body = await request.json().catch(() => null);
    const companyId = hubspotId(body?.companyId);
    const contactId = hubspotId(body?.contactId);
    const pipelineId = typeof body?.pipelineId === "string" ? body.pipelineId.trim() : "";
    const startAt = typeof body?.startAt === "string" ? body.startAt.trim() : "";

    if (!companyId) return NextResponse.json({ error: "companyId est obligatoire (identifiant HubSpot de l'entreprise)." }, { status: 400 });
    if (!contactId) return NextResponse.json({ error: "contactId est obligatoire (identifiant HubSpot du contact)." }, { status: 400 });
    if (!UUID.test(pipelineId)) return NextResponse.json({ error: "pipelineId est obligatoire (identifiant du pipeline gando.pro)." }, { status: 400 });
    if (!startAt || Number.isNaN(Date.parse(startAt))) return NextResponse.json({ error: "startAt est obligatoire (date ISO valide)." }, { status: 400 });

    const { dealId, created } = await createGandoDeal({ companyId, contactId, pipelineId, startAt, actorEmail: access.email });
    return NextResponse.json({ deal: { id: dealId }, created }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
