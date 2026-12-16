// Pure helpers of the single write path of a company's prospecting status
// (POST /api/companies/[id]/status): body parsing, note text, HubSpot error
// reading and local cache columns.
//
// No network call, no hidden clock. The only import is the rules module, so the
// Node tests can load this file next to it.

import { CALL_RESULTS, DISCARD_REASON_LABELS, PROSPECTION_STATUSES, type CallResult, type ProspectionState, type ProspectionStatus } from "./prospection";

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export type StatusChangeCode = "CORPS_INVALIDE" | "CONTACT_NON_ASSOCIE" | "ENTREPRISE_INTROUVABLE" | "CHAMP_HUBSPOT_MANQUANT";

// The write was refused before or while writing. `message` is French and can be shown as is.
export class StatusChangeError extends Error {
  status: number;
  code: StatusChangeCode;

  constructor(code: StatusChangeCode, status: number, message: string) {
    super(message);
    this.name = "StatusChangeError";
    this.code = code;
    this.status = status;
  }
}

export type StatusChangeInput =
  | { resultat: CallResult; rappel?: string; motif?: string; note?: string; contactId?: string }
  | { statut: ProspectionStatus; rappel?: string | null; motif?: string; note?: string };

// Written to `qualification_source`. Any value other than the missed-meeting
// marker also clears that marker on the next read.
export const PROSPECTION_SOURCE = "gando_pro";

const MAX_NOTE_LENGTH = 20000;
const MISSING_FIELD_CODES = ["PROPERTY_DOESNT_EXIST", "INVALID_OPTION"] as const;
// How far from an error code a property name may sit and still belong to it.
const ERROR_NAME_WINDOW = 400;

// ---------------------------------------------------------------------------
// Request body
// ---------------------------------------------------------------------------

// Shape checks only. Business rules (date in the future, motif required or
// known) stay in applyCallResult / applyManualStatus, so the end-of-call
// window and this route refuse the same input with the same message.
export function parseStatusBody(body: unknown): StatusChangeInput {
  if (!isPlainObject(body)) throw invalidBody("Corps de la requête invalide.");
  const hasResult = present(body.resultat);
  const hasStatus = present(body.statut);
  if (hasResult && hasStatus) throw invalidBody("Envoyez un résultat d’appel ou un statut, pas les deux.");
  if (!hasResult && !hasStatus) throw invalidBody("Indiquez un résultat d’appel ou un statut.");

  const motif = parseMotif(body.motif);
  const note = parseNote(body.note);

  if (hasResult) {
    if (!CALL_RESULTS.some(result => result.value === body.resultat)) throw invalidBody("Résultat d’appel inconnu.");
    const rappel = parseRappel(body.rappel);
    const contactId = parseContactId(body.contactId);
    return {
      resultat: body.resultat as CallResult,
      ...(rappel ? { rappel } : {}),
      ...(motif !== undefined ? { motif } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(contactId !== undefined ? { contactId } : {}),
    };
  }

  if (!(PROSPECTION_STATUSES as readonly unknown[]).includes(body.statut)) throw invalidBody("Statut de prospection inconnu.");
  // Manual mode keeps undefined (keep the date) apart from null (clear it).
  const rappel = parseRappel(body.rappel);
  return {
    statut: body.statut as ProspectionStatus,
    ...(rappel !== undefined ? { rappel } : {}),
    ...(motif !== undefined ? { motif } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

// undefined: absent; null: cleared ("" and blanks too); otherwise the string as sent.
function parseRappel(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw invalidBody("La date de rappel n’est pas valide.");
  return value.trim() === "" ? null : value;
}

function parseMotif(value: unknown): string | undefined {
  if (!present(value)) return undefined;
  if (typeof value !== "string") throw invalidBody("Ce motif d’écart n’existe pas.");
  return value.trim() || undefined;
}

function parseNote(value: unknown): string | undefined {
  if (!present(value)) return undefined;
  if (typeof value !== "string") throw invalidBody("La note n’est pas valide.");
  const note = value.trim();
  if (note.length > MAX_NOTE_LENGTH) throw invalidBody("La note est trop longue.");
  return note || undefined;
}

function parseContactId(value: unknown): string | undefined {
  if (!present(value) || value === "") return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return value.trim();
  throw invalidBody("Identifiant de contact invalide.");
}

function invalidBody(message: string): StatusChangeError {
  return new StatusChangeError("CORPS_INVALIDE", 400, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// JSON has no undefined: null counts as absent too.
function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

// ---------------------------------------------------------------------------
// HubSpot note
// ---------------------------------------------------------------------------

const NOTE_DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// « 17/12/2026 à 09:00 », Paris time whatever the server's time zone.
export function formatNoteReminder(iso: string): string {
  const parts: Record<string, string> = {};
  for (const part of NOTE_DATE_FORMAT.formatToParts(new Date(iso))) parts[part.type] = part.value;
  return `${parts.day}/${parts.month}/${parts.year} à ${parts.hour}:${parts.minute}`;
}

// `state` is the new state, after the change.
export function buildProspectionNote(args: {
  input: StatusChangeInput;
  state: Pick<ProspectionState, "statut" | "rappel" | "motif">;
  actor: { email: string; name?: string };
}): string {
  const { input, state, actor } = args;
  const lines: string[] = [];
  if ("resultat" in input) {
    const label = CALL_RESULTS.find(result => result.value === input.resultat)?.label ?? input.resultat;
    lines.push(`Fin d'appel : ${label}`);
  } else {
    lines.push(`Prospection modifiée : ${state.statut}`);
  }
  if (state.rappel) lines.push(`Rappel : ${formatNoteReminder(state.rappel)}`);
  if (state.statut === "Écarté" && state.motif) lines.push(`Motif : ${DISCARD_REASON_LABELS[state.motif] ?? state.motif}`);
  if (input.note) lines.push(input.note);
  const author = actor.name?.trim() || actor.email?.trim() || "un utilisateur";
  lines.push(`Par ${author}, depuis gando.pro`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// HubSpot write errors
// ---------------------------------------------------------------------------

// Name of the HubSpot field (or option) missing for a write, read from the
// error thrown by hubspotJson; null when the error is something else.
// HubSpot embeds its validation list as JSON in the message, and the payload
// is stringified here, so quotes may come escaped once or more.
export function missingHubSpotField(error: unknown, properties: Record<string, string>): string | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { message?: unknown; details?: unknown };
  const haystack = `${typeof e.message === "string" ? e.message : ""}\n${safeStringify(e.details)}`.replace(/\\+"/g, '"');

  const names = Object.keys(properties);
  for (const code of MISSING_FIELD_CODES) {
    for (let at = haystack.indexOf(code); at !== -1; at = haystack.indexOf(code, at + code.length)) {
      const name = propertyNear(haystack, at, names);
      if (!name) continue;
      return code === "INVALID_OPTION" ? `option « ${properties[name]} » de ${name}` : name;
    }
  }
  return null;
}

export function missingFieldMessage(name: string): string {
  return `Champ HubSpot manquant : ${name}. Voir GAN-2000.`;
}

// The error object around `at` first (`"name":"motif_ecart"`), then the nearest
// quoted property name (`"propertyName":["motif_ecart"]` in the errors array).
function propertyNear(haystack: string, at: number, names: string[]): string | null {
  const start = haystack.lastIndexOf("{", at);
  const end = haystack.indexOf("}", at);
  if (start !== -1 && end !== -1) {
    const named = /"name"\s*:\s*"([^"]+)"/.exec(haystack.slice(start, end + 1));
    if (named && names.includes(named[1])) return named[1];
  }
  let best: { name: string; distance: number } | null = null;
  for (const name of names) {
    const quoted = `"${name}"`;
    for (let i = haystack.indexOf(quoted); i !== -1; i = haystack.indexOf(quoted, i + 1)) {
      const distance = Math.abs(i - at);
      if (distance <= ERROR_NAME_WINDOW && (!best || distance < best.distance)) best = { name, distance };
    }
  }
  return best?.name ?? null;
}

function safeStringify(value: unknown): string {
  if (value === undefined) return "";
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Local cache
// ---------------------------------------------------------------------------

// Columns of the Supabase `companies` row that follow a status change.
// Without a comment the previous local note stays: it may exist nowhere else
// until a later data migration copies it to HubSpot.
export function localCacheColumns(state: Pick<ProspectionState, "statut" | "rappel">, comment: string | undefined) {
  return {
    prospecting_status: state.statut,
    qualification_status: state.statut,
    qualification_next_action_at: state.rappel ?? null,
    qualification_source: PROSPECTION_SOURCE,
    ...(comment ? { qualification_reason: comment } : {}),
  };
}
