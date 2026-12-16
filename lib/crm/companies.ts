import "server-only";

import { hubspotJson } from "@/lib/hubspot";
import { createCompanyNote } from "@/lib/hubspot/notes";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  applyCallResult,
  applyManualStatus,
  readProspection,
  toHubSpotProperties,
  type ContactQuality,
  type DiscardReason,
  type ProspectionState,
  type ProspectionStatus,
} from "./prospection";
import {
  StatusChangeError,
  buildProspectionNote,
  localCacheColumns,
  missingFieldMessage,
  missingHubSpotField,
  type StatusChangeInput,
} from "./status-change";

export type ProspectionStatusResult = {
  company: { id: string; statut: ProspectionStatus; rappel: string | null; motif: DiscardReason | null; tentatives: number };
  note: { id: string } | null;
};

type HubSpotError = Error & { status?: number; details?: unknown };
type HubSpotRecord = { id?: string; properties?: Record<string, unknown>; updatedAt?: string; [key: string]: unknown };

const COMPANY_PROPERTIES = "statut_prospection,date_de_rappel,motif_ecart,nb_tentatives,lifecyclestage";

// The single write path of a company's prospecting status.
//
// It writes the 4 prospecting fields of the company, `qualite_contact` of the
// contact for a wrong contact only, one note, and the local cache row.
// It never writes hs_lead_status, statut_de_lappel or lifecyclestage, never
// creates a HubSpot property or option, a task or a calendar event.
export async function setProspectionStatus(
  companyId: string,
  input: StatusChangeInput,
  actor: { email: string; name?: string },
  now: Date = new Date(),
): Promise<ProspectionStatusResult> {
  const id = encodeURIComponent(companyId);

  // 1. HubSpot is the source of truth.
  let company: HubSpotRecord;
  try {
    company = await hubspotJson(`/crm/objects/2026-03/companies/${id}?properties=${COMPANY_PROPERTIES}`);
  } catch (error) {
    if ((error as HubSpotError).status === 404) {
      throw new StatusChangeError("ENTREPRISE_INTROUVABLE", 404, "Entreprise introuvable dans HubSpot.");
    }
    throw error;
  }

  // 2. The cache must not block a write: a read error counts as no row.
  const supabase = getSupabaseAdmin();
  const { data: row, error: readError } = await supabase.from("companies").select("*").eq("hubspot_id", companyId).maybeSingle();
  if (readError) console.error("Unable to read the local company row", companyId, readError);
  const local = readError ? null : row;

  // 3. Only two local columns: the callback date while HubSpot's is empty, and
  // the source that carries the missed-meeting marker. raw_data is stale.
  const state: ProspectionState = readProspection({
    properties: company.properties,
    qualification_next_action_at: local?.qualification_next_action_at,
    qualification_source: local?.qualification_source,
  });

  // 4. Business rules; ProspectionRuleError goes up as is.
  let next: ProspectionState;
  let qualiteContact: ContactQuality | null = null;
  if ("resultat" in input) {
    const result = applyCallResult(state, input, now);
    next = result;
    qualiteContact = result.qualiteContact;
  } else {
    next = applyManualStatus(state, input, now);
  }

  // 5. Checked before any write, so a wrong contact id leaves nothing half done.
  const contactId = "resultat" in input && input.resultat === "MAUVAIS_CONTACT" ? input.contactId : undefined;
  if (contactId) await assertContactOfCompany(contactId, companyId);

  // 6. One PATCH with the 4 fields. If it fails, nothing else is done.
  const properties = toHubSpotProperties(next);
  let updated: HubSpotRecord;
  try {
    updated = await hubspotJson(`/crm/objects/2026-03/companies/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ properties }),
    });
  } catch (error) {
    throw asMissingField(error, properties);
  }

  // 7. The company is written: the cache must follow even if the contact fails,
  // and retrying a wrong contact is harmless.
  let contactError: unknown = null;
  if (contactId && qualiteContact) {
    const contactProperties = { qualite_contact: qualiteContact };
    try {
      await hubspotJson(`/crm/objects/2026-03/contacts/${encodeURIComponent(contactId)}`, {
        method: "PATCH",
        body: JSON.stringify({ properties: contactProperties }),
      });
    } catch (error) {
      contactError = asMissingField(error, contactProperties);
    }
  }

  // 8. A failed note does not fail the call: a retry would count a second attempt.
  let note: { id: string | number } | null = null;
  try {
    note = await createCompanyNote(companyId, buildProspectionNote({ input, state: next, actor }));
  } catch (error) {
    console.error("Unable to create the prospecting note", companyId, error);
  }

  // 9. Same reason: HubSpot is written and the 30-minute sync repairs the cache.
  if (local) {
    try {
      const writtenAt = now.toISOString();
      const rawData = (local.raw_data ?? {}) as HubSpotRecord;
      const { error } = await supabase.from("companies").update({
        raw_data: {
          ...rawData,
          properties: { ...(rawData.properties ?? {}), ...properties, ...(updated.properties ?? {}) },
          updatedAt: writtenAt,
        },
        hubspot_updated_at: writtenAt,
        ...localCacheColumns(next, input.note),
      }).eq("hubspot_id", companyId);
      if (error) throw error;
    } catch (error) {
      console.error("Unable to update the local company row", companyId, error);
    }
  }

  if (contactError) throw contactError;

  return {
    company: { id: companyId, statut: next.statut, rappel: next.rappel, motif: next.motif, tentatives: next.tentatives },
    note: note ? { id: String(note.id) } : null,
  };
}

async function assertContactOfCompany(contactId: string, companyId: string) {
  const refused = () => new StatusChangeError("CONTACT_NON_ASSOCIE", 400, "Ce contact n’est pas associé à cette entreprise.");
  let contact: { associations?: { companies?: { results?: Array<{ id?: string | number }> } } };
  try {
    contact = await hubspotJson(`/crm/objects/2026-03/contacts/${encodeURIComponent(contactId)}?associations=companies`);
  } catch (error) {
    if ((error as HubSpotError).status === 404) throw refused();
    throw error;
  }
  const companyIds = (contact.associations?.companies?.results ?? []).map(item => String(item.id));
  if (!companyIds.includes(String(companyId))) throw refused();
}

// A missing HubSpot field or option becomes a 503 naming it; anything else is unchanged.
function asMissingField(error: unknown, properties: Record<string, string>): unknown {
  const name = missingHubSpotField(error, properties);
  return name ? new StatusChangeError("CHAMP_HUBSPOT_MANQUANT", 503, missingFieldMessage(name)) : error;
}
