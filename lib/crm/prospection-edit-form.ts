// Rules of the status tile of the company page (components/company-prospection-status-editor.tsx):
// which fields each status asks for, what blocks « Enregistrer », what is sent to
// POST /api/companies/{id}/status in edit mode, and the information line under the tile.
//
// Pure functions: no network call, no React, no hidden clock (the current
// instant is always a parameter). The business rules themselves (a callback
// date in the future, a reason to discard) are not rewritten here: they are
// read from applyCallResult in ./prospection, so the tile and the route refuse
// the same input with the same message.

import { fieldOfRule, formatReminder, localInputToIso, toLocalInputValue, type CallResultField } from "./call-result-form";
import {
  DISCARD_REASON_LABELS,
  ProspectionRuleError,
  applyCallResult,
  readProspection,
  type ProspectionState,
  type ProspectionStatus,
} from "./prospection";

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export type ProspectionEditValues = {
  statut: ProspectionStatus | "";
  rappel: string;   // value of a datetime-local input (browser time), "" when empty
  motif: string;    // a DiscardReason, "" when none chosen
  note: string;
};

// Body of POST /api/companies/{id}/status in edit mode. Only the fields the status uses.
export type ProspectionEditPayload = {
  statut: ProspectionStatus;
  // « Tentative », « Contact établi » and « À relancer » only. An ISO instant
  // sets the date; null clears it. The route keeps the current date when the
  // field is absent, so an empty date field must be sent as null.
  rappel?: string | null;
  motif?: string;   // « Écarté » only
  note?: string;
};

export type ProspectionEditCheck =
  | { ok: true; payload: ProspectionEditPayload }
  // `field` tells which field the message goes under (null: no field, no message).
  | { ok: false; field: CallResultField | null; message: string };

// What each status asks for once chosen. The callback date is always optional.
export const PROSPECTION_EDIT_FIELDS: Readonly<Record<ProspectionStatus, { rappel: boolean; motif: boolean }>> = {
  "À contacter": { rappel: false, motif: false },
  "Tentative": { rappel: true, motif: false },
  "Contact établi": { rappel: true, motif: false },
  "À relancer": { rappel: true, motif: false },
  "RDV posé": { rappel: false, motif: false },
  "Écarté": { rappel: false, motif: true },
};

// ---------------------------------------------------------------------------
// Form values
// ---------------------------------------------------------------------------

// The values the tile starts from: what the company has now, and no note.
export function editValuesOf(state: ProspectionState): ProspectionEditValues {
  const fields = PROSPECTION_EDIT_FIELDS[state.statut];
  const rappel = fields.rappel && state.rappel ? toLocalInputValue(new Date(state.rappel)) : "";
  return { statut: state.statut, rappel, motif: fields.motif ? state.motif ?? "" : "", note: "" };
}

// Values after the user picks a status. The date and the reason never carry
// over from another status; picking the current status again brings back what
// the company has.
export function chooseEditStatus(
  values: ProspectionEditValues,
  statut: ProspectionStatus,
  original: ProspectionEditValues,
): ProspectionEditValues {
  if (values.statut === statut) return values;
  if (statut === original.statut) return { ...values, statut, rappel: original.rappel, motif: original.motif };
  return { ...values, statut, rappel: "", motif: "" };
}

// Is there something to save? Nothing changed, nothing written: an account that
// carries an old status keeps it in HubSpot until someone edits it.
export function hasEditChanges(values: ProspectionEditValues, original: ProspectionEditValues): boolean {
  if (!values.statut) return false;
  return values.statut !== original.statut
    || values.rappel.trim() !== original.rappel.trim()
    || values.motif.trim() !== original.motif.trim();
}

// ---------------------------------------------------------------------------
// Checking and building the payload
// ---------------------------------------------------------------------------

export function checkProspectionEdit(values: ProspectionEditValues, now: Date): ProspectionEditCheck {
  const { statut } = values;
  if (!statut) return { ok: false, field: null, message: "" };
  const fields = PROSPECTION_EDIT_FIELDS[statut];
  const typed = fields.rappel ? values.rappel.trim() : "";
  const rappel = typed ? localInputToIso(typed) ?? typed : null; // an impossible date stays as typed, the rule refuses it

  const empty = readProspection(null);
  try {
    // « Échange, à suivre » takes an optional date: it checks the date exactly as the call result does.
    if (rappel) applyCallResult(empty, { resultat: "ECHANGE_A_SUIVRE", rappel }, now);
    if (fields.motif) applyCallResult(empty, { resultat: "ECARTER", motif: values.motif }, now);
  } catch (error) {
    if (error instanceof ProspectionRuleError) {
      return { ok: false, field: fieldOfRule(error.code), message: error.message };
    }
    throw error;
  }

  const payload: ProspectionEditPayload = { statut };
  if (fields.rappel) payload.rappel = rappel; // null when the field is empty: clears the date
  if (fields.motif) payload.motif = values.motif.trim();
  const note = values.note.trim();
  if (note) payload.note = note;
  return { ok: true, payload };
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

// The read-only line under the tile: the callback date if there is one, the
// reason of a discarded account, the attempts when there are any.
export function prospectionInfoLine(state: ProspectionState): string {
  const parts: string[] = [];
  const rappel = formatReminder(state.rappel);
  if (rappel) parts.push(`Rappel : ${rappel}`);
  if (state.statut === "Écarté" && state.motif) parts.push(`Motif : ${DISCARD_REASON_LABELS[state.motif]}`);
  if (state.tentatives > 0) parts.push(`${state.tentatives} tentative${state.tentatives > 1 ? "s" : ""}`);
  return parts.join(" · ");
}
