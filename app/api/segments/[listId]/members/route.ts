import { NextRequest, NextResponse } from "next/server";
import { hubspotJsonWithServiceFallback } from "@/lib/hubspot-service-fallback";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { mergeWithFreshProspection, summarizeProspection } from "@/lib/crm/company-queue";
import { readProspection } from "@/lib/crm/prospection";
import { companiesWithWonDeal } from "@/lib/crm/won-deals";

const contactProps = ["firstname","lastname","email","phone","mobilephone","company","jobtitle","hubspot_owner_id","statut_prospection","resultat_prospection","statut_de_lappel","date_prochaine_relance","minari_call_count","referly_call_outcome","referly_reason_to_reach_out","state","city","country","zip","hs_last_sales_activity_timestamp","notes_last_contacted","hs_object_source_label","createdate"];

const companyProps = [
  "name","domain","phone","website","zip","city","state","country","industry","description","hubspot_owner_id",
  "num_associated_contacts","num_associated_deals","hs_lead_status","lifecyclestage","statut_de_lappel","date_de_rappel","statut_prospection",
  "notes_next_activity_date","notes_last_updated","hs_last_sales_activity_timestamp","hs_object_source_label","createdate",
  "motif_ecart","nb_tentatives",
];

const QUALIFICATION_COLUMNS = [
  "qualification_status","qualification_score","qualification_reason","qualification_last_activity_at","qualification_next_action_at",
  "qualification_contacts_count","qualification_open_tasks","qualification_overdue_tasks","qualification_deals_count",
  "qualification_last_call_status","qualification_source","prospecting_status",
];

function qualificationProperties(row: any) {
  const value = (input: unknown) => input === undefined || input === null ? undefined : String(input);
  return {
    qualification_status: value(row?.qualification_status || row?.prospecting_status),
    qualification_score: value(row?.qualification_score),
    qualification_reason: value(row?.qualification_reason),
    qualification_last_activity_at: value(row?.qualification_last_activity_at),
    qualification_next_action_at: value(row?.qualification_next_action_at),
    qualification_contacts_count: value(row?.qualification_contacts_count),
    qualification_open_tasks: value(row?.qualification_open_tasks),
    qualification_overdue_tasks: value(row?.qualification_overdue_tasks),
    qualification_deals_count: value(row?.qualification_deals_count),
    qualification_last_call_status: value(row?.qualification_last_call_status),
    qualification_source: value(row?.qualification_source),
  };
}

// The local columns the status module reads (they are fresher than HubSpot's copy).
function pickQualification(row: any) {
  return {
    qualification_next_action_at: row?.qualification_next_action_at,
    qualification_source: row?.qualification_source,
    qualification_status: row?.qualification_status,
    prospecting_status: row?.prospecting_status,
  };
}

type AssociatedContactPhone = {
  id: string;
  phone?: string;
  name?: string;
};

async function associatedContactPhones(companyIds: string[]) {
  const result = new Map<string, AssociatedContactPhone>();
  if (!companyIds.length) return result;

  try {
    const associations = await hubspotJsonWithServiceFallback(`/crm/v3/associations/companies/contacts/batch/read`, {
      method: "POST",
      body: JSON.stringify({ inputs: companyIds.map(id => ({ id })) }),
    });

    const companyToContacts = new Map<string, string[]>();
    const allContactIds = new Set<string>();
    for (const association of associations.results ?? []) {
      const companyId = String(association?.from?.id || association?.from?.objectId || association?.id || "");
      if (!companyId) continue;
      const targets = Array.isArray(association?.to) ? association.to : Array.isArray(association?.results) ? association.results : [];
      const ids: string[] = targets.map((target: any) => String(target?.id || target?.toObjectId || target?.objectId || "")).filter(Boolean);
      companyToContacts.set(companyId, ids);
      ids.forEach((id: string) => allContactIds.add(id));
    }

    const contactIds = Array.from(allContactIds);
    if (!contactIds.length) return result;
    const contacts = await hubspotJsonWithServiceFallback(`/crm/objects/2026-03/contacts/batch/read`, {
      method: "POST",
      body: JSON.stringify({
        properties: ["firstname", "lastname", "email", "phone", "mobilephone"],
        inputs: contactIds.map((id: string) => ({ id })),
      }),
    });
    const contactById = new Map<string, Record<string, unknown>>((contacts.results ?? []).map((contact: any) => [String(contact.id), contact.properties ?? {}]));

    for (const [companyId, ids] of companyToContacts) {
      let fallback: AssociatedContactPhone | null = null;
      for (const contactId of ids) {
        const properties = contactById.get(contactId) || {};
        const phone = String(properties.phone || properties.mobilephone || "").trim();
        const name = [properties.firstname, properties.lastname].filter(Boolean).join(" ") || String(properties.email || "") || undefined;
        const candidate: AssociatedContactPhone = { id: contactId, phone: phone || undefined, name };
        if (!fallback) fallback = candidate;
        if (phone) { fallback = candidate; break; }
      }
      if (fallback) result.set(companyId, fallback);
    }
  } catch (error) {
    console.error("HubSpot associated contact phone batch:", error);
  }

  return result;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ listId: string }> }) {
  try {
    const { listId } = await params;
    const url = new URL(request.url);
    const after = url.searchParams.get("after");
    const objectTypeId = url.searchParams.get("objectTypeId") === "0-2" ? "0-2" : "0-1";
    const objectPath = objectTypeId === "0-2" ? "companies" : "contacts";
    const props = objectTypeId === "0-2" ? companyProps : contactProps;
    const membershipPath = `/crm/lists/2026-03/${encodeURIComponent(listId)}/memberships?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`;
    const memberships = await hubspotJsonWithServiceFallback(membershipPath);
    const ids = (memberships.results ?? []).map((r: { recordId: string }) => String(r.recordId));
    if (!ids.length) return NextResponse.json({ results: [], total: memberships.total ?? 0, paging: memberships.paging ?? null });

    const select = objectTypeId === "0-2" ? `id,hubspot_id,raw_data,${QUALIFICATION_COLUMNS.join(",")}` : "hubspot_id,raw_data";
    const { data, error } = await getSupabaseAdmin()
      .from(objectPath)
      .select(select)
      .in("hubspot_id", ids);
    if (error) throw error;
    const byId = new Map((data ?? []).map((row: any) => [String(row.hubspot_id), row]));

    const fresh = await hubspotJsonWithServiceFallback(`/crm/objects/2026-03/${objectPath}/batch/read`, {
      method: "POST",
      body: JSON.stringify({ properties: props, inputs: ids.map((id: string) => ({ id })) }),
    });
    const freshById = new Map((fresh.results ?? []).map((r: any) => [String(r.id), r.properties ?? {}]));
    const associatedPhones = objectTypeId === "0-2" ? await associatedContactPhones(ids) : new Map<string, AssociatedContactPhone>();

    if (objectTypeId === "0-2") {
      const cockpitIds = ids.map((id: string) => (byId.get(id) as any)?.id).filter(Boolean).map(String);
      const wonDealCompanies = await companiesWithWonDeal(cockpitIds);
      const results = ids.map((id: string) => {
        const local: any = byId.get(id);
        const fresh = freshById.get(id) as Record<string, unknown> | undefined;
        const localQualification = qualificationProperties(local);
        const associatedContact = associatedPhones.get(id);
        const companyPhone = String(fresh?.phone || local?.raw_data?.properties?.phone || "").trim();
        const effectivePhone = companyPhone || associatedContact?.phone || "";
        // HubSpot is the source of truth for the prospection fields: a field it
        // returns empty is not refilled from the Cockpit cache.
        const merged = mergeWithFreshProspection({ ...(local?.raw_data?.properties ?? {}), ...localQualification }, fresh);
        const prospection = readProspection({ properties: merged, ...pickQualification(local) }, {
          hasWonDeal: Boolean(local?.id) && wonDealCompanies.has(String(local.id)),
        });
        return {
          id,
          prospection: summarizeProspection(prospection),
          properties: {
            ...merged,
            phone: effectivePhone || undefined,
            associated_contact_phone: associatedContact?.phone,
            associated_contact_name: associatedContact?.name,
            phone_source: companyPhone ? "company" : associatedContact?.phone ? "associated_contact" : undefined,
            qualification_last_call_status: fresh?.statut_de_lappel
              ? String(fresh.statut_de_lappel)
              : localQualification.qualification_last_call_status,
          },
        };
      });
      return NextResponse.json({ results, total: memberships.total ?? results.length, paging: memberships.paging ?? null });
    }

    const results = ids.map((id: string) => {
      const local: any = byId.get(id);
      return {
        id,
        properties: {
          ...(local?.raw_data?.properties ?? {}),
          ...(freshById.get(id) ?? {}),
        },
      };
    });

    return NextResponse.json({ results, total: memberships.total ?? results.length, paging: memberships.paging ?? null });
  } catch (error) {
    const e = error as Error & { status?: number };
    return NextResponse.json({ error: e.message || "Erreur", details: e }, { status: e.status || 500 });
  }
}
