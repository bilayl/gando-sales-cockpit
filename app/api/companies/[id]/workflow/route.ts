import { NextRequest, NextResponse } from "next/server";
import { requireCockpitAccess } from "@/lib/cockpit-access";
import { setProspectionStatus } from "@/lib/crm/companies";
import { LegacyWorkflowError, legacyWorkflowBody, legacyWorkflowResponse } from "@/lib/crm/legacy-workflow";
import { ProspectionRuleError } from "@/lib/crm/prospection";
import { StatusChangeError, parseStatusBody } from "@/lib/crm/status-change";
import { apiError } from "@/lib/hubspot";

export const maxDuration = 60;

// Old entry point of the status change, kept for the screens that still call
// it: the action becomes a manual edit of the single write path. No task, no
// calendar event, no contact write any more.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireCockpitAccess();
    const { id } = await params;
    if (!/^\d+$/.test(id)) {
      return NextResponse.json({ error: "Identifiant HubSpot entreprise invalide." }, { status: 400 });
    }

    const now = new Date();
    const { action, body } = legacyWorkflowBody(await request.json().catch(() => null), now);
    const input = parseStatusBody(body);
    const result = await setProspectionStatus(id, input, { email: access.email ?? "", name: access.displayName }, now);
    return NextResponse.json(legacyWorkflowResponse(action, result));
  } catch (error) {
    if (error instanceof LegacyWorkflowError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ProspectionRuleError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof StatusChangeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return apiError(error);
  }
}
