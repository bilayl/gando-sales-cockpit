// Glue between a company record and the status module (lib/crm/prospection.ts).
//
// Pure functions, no network call and no hidden clock: the segment route uses
// them to build what it returns, the screens use them to read it back. The
// rules themselves (statuses, queue bucket, queue order) stay in the module.

import { readProspection, type CompanyRecord, type ProspectionState } from "./prospection";

// What the segment route returns for every company, next to its properties.
export type ProspectionSummary = Pick<ProspectionState, "statut" | "rappel" | "motif" | "tentatives" | "client">;

// A company as the screens receive it: HubSpot properties, plus the summary
// computed by the server when the record comes from the segment route.
export type CompanyWithProspection = {
  properties?: Record<string, unknown> | null;
  prospection?: Partial<ProspectionSummary> | null;
  [column: string]: unknown;
};

// Fields where HubSpot is the source of truth. When HubSpot returns one of them
// empty, a value found in the Cockpit cache is stale (a callback date cleared by
// a call result, a status reset) and must not be brought back.
export const FRESH_PROSPECTION_FIELDS = [
  "statut_prospection",
  "date_de_rappel",
  "motif_ecart",
  "nb_tentatives",
  "lifecyclestage",
  "notes_next_activity_date",
] as const;

function hasValue(value: unknown) {
  if (value === undefined || value === null) return false;
  return typeof value !== "string" || value.trim() !== "";
}

// Cached properties completed by the fresh HubSpot ones. `fresh` undefined means
// HubSpot did not answer for this record: the cache is all there is.
export function mergeWithFreshProspection(
  cached: Record<string, unknown> | null | undefined,
  fresh: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(cached ?? {}), ...(fresh ?? {}) };
  if (!fresh) return merged;
  for (const field of FRESH_PROSPECTION_FIELDS) {
    if (!hasValue(fresh[field])) delete merged[field];
  }
  return merged;
}

export function summarizeProspection(state: ProspectionState): ProspectionSummary {
  return {
    statut: state.statut,
    rappel: state.rappel,
    motif: state.motif,
    tentatives: state.tentatives,
    client: state.client,
  };
}

// HubSpot flags a won deal with hs_is_closed_won; `closedwon` is the stage of
// HubSpot's default pipeline. The local copy of a deal may carry either one.
export function isWonDeal(deal: { stage_id?: unknown; raw_data?: { properties?: Record<string, unknown> | null } | null }): boolean {
  const flag = String(deal.raw_data?.properties?.hs_is_closed_won ?? "").trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  return String(deal.stage_id ?? deal.raw_data?.properties?.dealstage ?? "").trim().toLowerCase() === "closedwon";
}

// The full state of a company on screen. The server knows about won deals (they
// are not on the company record): its `client` flag is kept whatever the
// properties say. The properties give the rest, including the missed meeting.
export function companyProspection(company: CompanyWithProspection | null | undefined): ProspectionState {
  return readProspection(company as CompanyRecord | null | undefined, {
    hasWonDeal: company?.prospection?.client === true,
  });
}
