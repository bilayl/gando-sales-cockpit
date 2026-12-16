import { hubspotJsonWithServiceFallback } from "@/lib/hubspot-service-fallback";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isWonDeal } from "@/lib/crm/company-queue";

const HUBSPOT_BATCH_SIZE = 100;

// Which of these companies have a won deal? Takes the Cockpit ids (companies.id)
// and answers with the ones that do. Read only.
//
// The deals of all the companies are loaded in ONE query. The deals table keeps
// only a few properties (see DEAL_PROPERTIES in lib/sync.ts): hs_is_closed_won is
// not among them, so the local copy tells a won deal only by its `closedwon`
// stage. The deals it cannot settle are read from HubSpot, 100 at a time. If
// HubSpot does not answer, the local answer stands and the route keeps working.
export async function companiesWithWonDeal(companyIds: string[]): Promise<Set<string>> {
  const won = new Set<string>();
  if (!companyIds.length) return won;

  const { data, error } = await getSupabaseAdmin()
    .from("deals")
    .select("company_id,hubspot_id,stage_id,raw_data")
    .in("company_id", companyIds);
  if (error) throw error;

  const undecided = new Map<string, string>(); // deal HubSpot id -> company id
  for (const deal of data ?? []) {
    const companyId = String(deal.company_id);
    if (won.has(companyId)) continue;
    if (isWonDeal(deal)) won.add(companyId);
    else undecided.set(String(deal.hubspot_id), companyId);
  }

  const toAsk = [...undecided.entries()].filter(([, companyId]) => !won.has(companyId));
  const batches: Array<Array<[string, string]>> = [];
  for (let index = 0; index < toAsk.length; index += HUBSPOT_BATCH_SIZE) {
    batches.push(toAsk.slice(index, index + HUBSPOT_BATCH_SIZE));
  }

  await Promise.all(batches.map(async batch => {
    try {
      const fresh = await hubspotJsonWithServiceFallback(`/crm/objects/2026-03/deals/batch/read`, {
        method: "POST",
        body: JSON.stringify({ properties: ["hs_is_closed_won", "dealstage"], inputs: batch.map(([dealId]) => ({ id: dealId })) }),
      });
      for (const record of fresh.results ?? []) {
        const companyId = undecided.get(String(record.id));
        if (companyId && isWonDeal({ raw_data: { properties: record.properties ?? {} } })) won.add(companyId);
      }
    } catch (hubspotError) {
      console.warn("Won deals: HubSpot read unavailable, using the Cockpit copy only:", hubspotError);
    }
  }));

  return won;
}
