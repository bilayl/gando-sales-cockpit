// Rules of the end-of-call window (components/call-result-dialog.tsx): which
// fields each result shows, what blocks « Enregistrer », and what is sent to
// POST /api/companies/{id}/status.
//
// Pure functions: no network call, no React, no hidden clock (the current
// instant is always a parameter). The business rules themselves (a callback
// date in the future, a reason to discard) are not rewritten here: they are
// read from applyCallResult in ./prospection, so the window and the route
// refuse the same input with the same message.

import {
  ProspectionRuleError,
  applyCallResult,
  queueBucket,
  readProspection,
  type CallResult,
  type CompanyRecord,
} from "./prospection";

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export type CallResultFormValues = {
  resultat: CallResult | null;
  rappel: string;     // value of a datetime-local input (browser time), "" when empty
  motif: string;      // a DiscardReason, "" when none chosen
  contactId: string;  // "" when none chosen
  note: string;
};

export type CallResultField = "rappel" | "motif";

export type CallResultFields = {
  rappel: "required" | "optional" | null;
  // The server picks the date: the window only shows what it will be.
  rappelAutomatique: boolean;
  motif: boolean;
  contact: boolean;
};

// What each result asks for once chosen. The note is always offered.
export const CALL_RESULT_FIELDS: Readonly<Record<CallResult, CallResultFields>> = {
  RDV_POSE: { rappel: null, rappelAutomatique: false, motif: false, contact: false },
  A_RAPPELER: { rappel: "required", rappelAutomatique: false, motif: false, contact: false },
  ECHANGE_A_SUIVRE: { rappel: "optional", rappelAutomatique: false, motif: false, contact: false },
  PAS_DE_REPONSE: { rappel: null, rappelAutomatique: true, motif: false, contact: false },
  MAUVAIS_CONTACT: { rappel: null, rappelAutomatique: false, motif: false, contact: true },
  ECARTER: { rappel: null, rappelAutomatique: false, motif: true, contact: false },
};

// Body of POST /api/companies/{id}/status. Only the fields the result uses.
export type CallResultPayload = {
  resultat: CallResult;
  rappel?: string;     // ISO instant: « À rappeler » and « Échange, à suivre » only
  motif?: string;      // « Écarter » only
  contactId?: string;  // « Mauvais contact » only
  note?: string;
};

export type CallResultCheck =
  | { ok: true; payload: CallResultPayload }
  // `field` tells which field the message goes under (null: no field, no message).
  | { ok: false; field: CallResultField | null; message: string };

export type ContactRecord = {
  id: string | number;
  properties?: Record<string, string | null | undefined> | null;
};

const PARIS_TIME_ZONE = "Europe/Paris";

// ---------------------------------------------------------------------------
// Form values
// ---------------------------------------------------------------------------

export function emptyCallResultForm(): CallResultFormValues {
  return { resultat: null, rappel: "", motif: "", contactId: "", note: "" };
}

// Values after the user picks a result. The callback date never carries over
// from another result: « À rappeler » starts empty (the date is agreed with
// the prospect), « Échange, à suivre » starts on the server's default.
export function chooseCallResult(
  values: CallResultFormValues,
  resultat: CallResult,
  company: CompanyRecord | null | undefined,
  now: Date,
): CallResultFormValues {
  if (values.resultat === resultat) return values;
  const rappel = resultat === "ECHANGE_A_SUIVRE" ? defaultReminderInput(company, now) : "";
  return { ...values, resultat, rappel };
}

// ---------------------------------------------------------------------------
// Checking and building the payload
// ---------------------------------------------------------------------------

export function checkCallResultForm(
  values: CallResultFormValues,
  company: CompanyRecord | null | undefined,
  now: Date,
): CallResultCheck {
  const { resultat } = values;
  if (!resultat) return { ok: false, field: null, message: "" };
  const fields = CALL_RESULT_FIELDS[resultat];
  const rappel = fields.rappel ? localInputToIso(values.rappel) : null;

  try {
    applyCallResult(readProspection(company), {
      resultat,
      rappel,
      motif: fields.motif ? values.motif : null,
    }, now);
  } catch (error) {
    if (error instanceof ProspectionRuleError) {
      return { ok: false, field: fieldOfRule(error.code), message: error.message };
    }
    throw error;
  }

  const payload: CallResultPayload = { resultat };
  if (rappel) payload.rappel = rappel;
  if (fields.motif) payload.motif = values.motif.trim();
  if (fields.contact && values.contactId.trim()) payload.contactId = values.contactId.trim();
  const note = values.note.trim();
  if (note) payload.note = note;
  return { ok: true, payload };
}

export function fieldOfRule(code: ProspectionRuleError["code"]): CallResultField | null {
  if (code === "RAPPEL_MANQUANT" || code === "RAPPEL_INVALIDE" || code === "RAPPEL_PASSE") return "rappel";
  if (code === "MOTIF_MANQUANT" || code === "MOTIF_INVALIDE") return "motif";
  return null;
}

// ---------------------------------------------------------------------------
// Callback dates
// ---------------------------------------------------------------------------

// The date the server will set for a result that does not take one from the
// user (« Pas de réponse », « Mauvais contact »), or its default for « Échange,
// à suivre ». It comes from applyCallResult, so it follows the 5th-attempt
// pause too once the attempt count is on the record.
export function previewReminder(
  company: CompanyRecord | null | undefined,
  resultat: CallResult,
  now: Date,
): string | null {
  try {
    return applyCallResult(readProspection(company), { resultat }, now).rappel;
  } catch (error) {
    if (error instanceof ProspectionRuleError) return null;
    throw error;
  }
}

export function defaultReminderInput(company: CompanyRecord | null | undefined, now: Date): string {
  const iso = previewReminder(company, "ECHANGE_A_SUIVRE", now);
  return iso ? toLocalInputValue(new Date(iso)) : "";
}

// Shortcuts next to the date field. Local time, as the field itself.
export function reminderShortcuts(now: Date): Array<{ label: string; value: string }> {
  const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  inTwoHours.setMinutes(0, 0, 0);
  return [
    { label: "+2 h", value: toLocalInputValue(inTwoHours) },
    { label: "Demain 09:00", value: toLocalInputValue(atNineIn(now, 1)) },
    { label: "J+3 09:00", value: toLocalInputValue(atNineIn(now, 3)) },
  ];
}

function atNineIn(now: Date, days: number): Date {
  const date = new Date(now.getTime());
  date.setDate(date.getDate() + days);
  date.setHours(9, 0, 0, 0);
  return date;
}

export function toLocalInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

// A datetime-local value to the instant it stands for in the browser's time
// zone. Empty or impossible values (month 13, 31 November) give null.
export function localInputToIso(value: string): string | null {
  const match = LOCAL_INPUT.exec(String(value ?? "").trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  const exact = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    && date.getHours() === hour && date.getMinutes() === minute;
  return exact ? date.toISOString() : null;
}

// ---------------------------------------------------------------------------
// Display (Paris time, like the 9:00 callbacks the server sets)
// ---------------------------------------------------------------------------

const REMINDER_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: PARIS_TIME_ZONE,
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function reminderParts(iso: string | null | undefined) {
  const ms = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(ms)) return null;
  const parts: Record<string, string> = {};
  for (const part of REMINDER_FORMAT.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return { weekday: parts.weekday, date: `${parts.day}/${parts.month}`, time: `${parts.hour}:${parts.minute}` };
}

// « 17/12 à 09:00 »
export function formatReminder(iso: string | null | undefined): string {
  const parts = reminderParts(iso);
  return parts ? `${parts.date} à ${parts.time}` : "";
}

// « jeudi 17/12 à 09:00 »
export function formatReminderWithDay(iso: string | null | undefined): string {
  const parts = reminderParts(iso);
  return parts ? `${parts.weekday} ${parts.date} à ${parts.time}` : "";
}

// « Enregistré : Pas de réponse, rappel le 17/12 à 09:00 »
export function savedMessage(label: string, rappel: string | null | undefined): string {
  const when = formatReminder(rappel);
  return when ? `Enregistré : ${label}, rappel le ${when}` : `Enregistré : ${label}`;
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export function contactLabel(contact: ContactRecord): string {
  const p = contact.properties ?? {};
  return [p.firstname, p.lastname].filter(Boolean).join(" ") || p.email || p.phone || `Contact ${contact.id}`;
}

// The contact to select when the window opens: the only one, else the one that
// was called (the task's contact, or the one whose number was dialled), else
// none. Several contacts and no way to tell leaves the choice to the user.
export function defaultContactId(
  contacts: ContactRecord[],
  calledContactId?: string | null,
  calledPhone?: string | null,
): string {
  if (contacts.length === 1) return String(contacts[0].id);
  const called = String(calledContactId ?? "").trim();
  if (called && contacts.some(contact => String(contact.id) === called)) return called;
  const phone = lastDigits(calledPhone);
  if (phone) {
    const match = contacts.find(contact => [contact.properties?.mobilephone, contact.properties?.phone].some(value => lastDigits(value) === phone));
    if (match) return String(match.id);
  }
  return "";
}

// The last 9 digits, so « +33 6 55 55 01 58 » and « 06 55 55 01 58 » match.
function lastDigits(value: string | null | undefined): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : "";
}

// ---------------------------------------------------------------------------
// Session queue
// ---------------------------------------------------------------------------

// « RDV posé » and « Écarté » accounts leave the call queue. The queue still
// reads the old stages, which do not know these two statuses.
export function isClosedForCalling(company: CompanyRecord | null | undefined, now: Date): boolean {
  const bucket = queueBucket(readProspection(company), now);
  return bucket === "rdv_poses" || bucket === "ecartes";
}
