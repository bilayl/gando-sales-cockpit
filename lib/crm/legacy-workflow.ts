// Translation of the old workflow actions (POST /api/companies/[id]/workflow)
// into a manual status edit of the single write path, and of its result back
// into the response shape the old screens read.
//
// Pure functions only: no network call, no hidden clock. The only import is the
// rules module, so the Node tests can load this file next to it.

import {
  applyCallResult,
  applyManualStatus,
  nextBusinessDay,
  toHubSpotProperties,
  ProspectionRuleError,
  type DiscardReason,
  type ProspectionState,
  type ProspectionStatus,
} from "./prospection";

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export const LEGACY_WORKFLOW_ACTIONS = [
  "NEW", "OPEN", "ATTEMPTED_TO_CONTACT", "CONNECTED", "FOLLOW_UP", "LATER",
  "DEMO_SCHEDULED", "OPEN_DEAL", "WON", "NOT_INTERESTED", "LOST",
] as const;
export type LegacyWorkflowAction = (typeof LEGACY_WORKFLOW_ACTIONS)[number];

// none: the status carries no date; nextBusinessDay / followUp: default used
// when no valid future date is supplied.
type ReminderRule = "none" | "nextBusinessDay" | "followUp";

const ACTION_TABLE: Record<LegacyWorkflowAction, { statut: ProspectionStatus; rappel: ReminderRule; motif?: DiscardReason }> = {
  NEW: { statut: "À contacter", rappel: "none" },
  OPEN: { statut: "À contacter", rappel: "none" },
  ATTEMPTED_TO_CONTACT: { statut: "Tentative", rappel: "nextBusinessDay" },
  CONNECTED: { statut: "Contact établi", rappel: "followUp" },
  FOLLOW_UP: { statut: "À relancer", rappel: "nextBusinessDay" },
  LATER: { statut: "À relancer", rappel: "nextBusinessDay" },
  DEMO_SCHEDULED: { statut: "RDV posé", rappel: "none" },
  OPEN_DEAL: { statut: "RDV posé", rappel: "none" },
  WON: { statut: "RDV posé", rappel: "none" },
  NOT_INTERESTED: { statut: "Écarté", rappel: "none", motif: "pas_interesse" },
  LOST: { statut: "Écarté", rappel: "none", motif: "autre" },
};

// Sent automatically by the CRM card with every status change: not a comment.
export const CRM_CARD_BOILERPLATE_REASON = "Statut modifié depuis la fiche CRM";

// Manual mode body of the single write path (same shape as POST /status).
export type LegacyStatusBody = {
  statut: ProspectionStatus;
  rappel: string | null;
  motif?: DiscardReason;
  note?: string;
};

// The action is missing or unknown. `message` is French and can be shown as is.
export class LegacyWorkflowError extends Error {
  status: number;

  constructor(message: string) {
    super(message);
    this.name = "LegacyWorkflowError";
    this.status = 400;
  }
}

const BLANK_STATE: ProspectionState = {
  statut: "À contacter", rappel: null, motif: null, tentatives: 0, client: false, rdvManque: false,
};

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

export function parseLegacyWorkflowAction(value: unknown): LegacyWorkflowAction {
  const action = typeof value === "string" ? value.trim() : "";
  if (!action) throw new LegacyWorkflowError("Indiquez une action de workflow.");
  if (!(LEGACY_WORKFLOW_ACTIONS as readonly string[]).includes(action)) {
    throw new LegacyWorkflowError("Action de workflow inconnue.");
  }
  return action as LegacyWorkflowAction;
}

// Old body `{ action, reminderAt, reason }` to the manual mode body.
// createTask, createCalendarEvent, createNote and contactId are ignored.
export function legacyWorkflowBody(body: unknown, now: Date): { action: LegacyWorkflowAction; body: LegacyStatusBody } {
  const fields = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const action = parseLegacyWorkflowAction(fields.action);
  const row = ACTION_TABLE[action];
  const note = legacyComment(fields.reason);
  return {
    action,
    body: {
      statut: row.statut,
      rappel: reminderFor(row.rappel, row.statut, fields.reminderAt, now),
      ...(row.motif ? { motif: row.motif } : {}),
      ...(note ? { note } : {}),
    },
  };
}

// The reason becomes the note comment, except the CRM card boilerplate.
export function legacyComment(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const comment = value.trim();
  if (!comment || comment === CRM_CARD_BOILERPLATE_REASON) return undefined;
  return comment;
}

// A supplied date is kept only when valid and in the future. Old screens may
// send a date without time (midnight today): they fall back to the default
// instead of being refused.
function reminderFor(rule: ReminderRule, statut: ProspectionStatus, value: unknown, now: Date): string | null {
  if (rule === "none") return null;
  return suppliedFutureDate(statut, value, now) ?? defaultReminder(rule, now);
}

// Same reading of the date as the single write path, so the date kept here is
// one setProspectionStatus accepts.
function suppliedFutureDate(statut: ProspectionStatus, value: unknown, now: Date): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    return applyManualStatus(BLANK_STATE, { statut, rappel: value }, now).rappel;
  } catch (error) {
    if (error instanceof ProspectionRuleError) return null;
    throw error;
  }
}

// Same defaults as a call result: « Pas de réponse » for the next business
// day, « Échange, à suivre » for J+3.
function defaultReminder(rule: Exclude<ReminderRule, "none">, now: Date): string {
  if (rule === "nextBusinessDay") return nextBusinessDay(now);
  return applyCallResult(BLANK_STATE, { resultat: "ECHANGE_A_SUIVRE" }, now).rappel ?? nextBusinessDay(now);
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

export type LegacyWorkflowResult = {
  company: { id: string; statut: ProspectionStatus; rappel: string | null; motif: DiscardReason | null; tentatives: number };
  note: { id: string } | null;
};

// The three old screens merge `company.properties` into their local state:
// the written fields and the local cache columns are enough. Nothing else is
// created any more, hence the empty contact, task and calendar.
export function legacyWorkflowResponse(action: LegacyWorkflowAction, result: LegacyWorkflowResult) {
  const { company } = result;
  const state: ProspectionState = { ...BLANK_STATE, statut: company.statut, rappel: company.rappel, motif: company.motif, tentatives: company.tentatives };
  return {
    company: {
      id: company.id,
      properties: {
        ...toHubSpotProperties(state),
        prospecting_status: company.statut,
        qualification_status: company.statut,
        qualification_next_action_at: company.rappel ?? "",
      },
    },
    contact: null,
    task: null,
    note: result.note,
    calendar: { created: false },
    workflow: { action, reminderAt: company.rappel, contactId: null, automationOwner: "company" },
  };
}
