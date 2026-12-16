import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { setProspectionStatus } from "@/lib/crm/companies";
import { ProspectionRuleError } from "@/lib/crm/prospection";
import { StatusChangeError, parseStatusBody } from "@/lib/crm/status-change";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

// Single write path of a company's prospecting status: end of call or manual edit.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireCockpitAccess();
    const { id } = await params;
    if (!/^\d+$/.test(id)) {
      return NextResponse.json({ error: "Identifiant HubSpot entreprise invalide." }, { status: 400 });
    }

    const input = parseStatusBody(await request.json().catch(() => null));
    const result = await setProspectionStatus(id, input, { email: access.email ?? "", name: access.displayName });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ProspectionRuleError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof StatusChangeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return apiError(error);
  }
}
