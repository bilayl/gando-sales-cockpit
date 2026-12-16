// Single source of truth for a company's prospecting status, the effect of a
// call result and the order of the call queue.
//
// Pure functions only: no network call, no HubSpot or Supabase import, no hidden
// clock (the current instant is always a parameter). The file has no import at
// all so it can be loaded by a client component, a route and the Node tests.

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export const PROSPECTION_STATUSES = [
  "À contacter", "Tentative", "Contact établi", "À relancer", "RDV posé", "Écarté",
] as const;
export type ProspectionStatus = (typeof PROSPECTION_STATUSES)[number];

export const DISCARD_REASONS = [
  "pas_interesse", "hors_cible", "numero_invalide", "injoignable",
  "deja_equipe", "transaction_perdue", "autre",
] as const;
export type DiscardReason = (typeof DISCARD_REASONS)[number];

export type CallResult =
  | "RDV_POSE" | "A_RAPPELER" | "ECHANGE_A_SUIVRE"
  | "PAS_DE_REPONSE" | "MAUVAIS_CONTACT" | "ECARTER";

export type ContactQuality = "bon_interlocuteur" | "mauvais_contact" | "numero_invalide";

export type ProspectionState = {
  statut: ProspectionStatus;
  rappel: string | null;        // ISO date
  motif: DiscardReason | null;
  tentatives: number;
  client: boolean;
  rdvManque: boolean;           // the account comes back from a missed meeting
};

export type QueueBucket = "a_appeler" | "plus_tard" | "rdv_poses" | "ecartes";

export type CallResultInput = {
  resultat: CallResult;
  rappel?: string | null;
  motif?: DiscardReason | string | null;
};

export type CallResultState = ProspectionState & { qualiteContact: ContactQuality | null };

export type ManualStatusInput = {
  statut: ProspectionStatus;
  rappel?: string | null;               // undefined: keep the current date; null or "": clear it
  motif?: DiscardReason | string | null;
};

export type ReadProspectionOptions = {
  // The caller knows the company has a won deal (deals are not on the record).
  hasWonDeal?: boolean;
};

// Both shapes of a company record found in the code: `{ properties }` from
// HubSpot (or merged with the cache by a route), and the local cache row
// `{ raw_data: { properties }, qualification_* columns }`.
export type CompanyRecord = {
  properties?: Record<string, unknown> | null;
  raw_data?: { properties?: Record<string, unknown> | null } | null;
  [column: string]: unknown;
};

export type ProspectionRuleCode =
  | "RAPPEL_MANQUANT" | "RAPPEL_INVALIDE" | "RAPPEL_PASSE"
  | "MOTIF_MANQUANT" | "MOTIF_INVALIDE" | "RESULTAT_INCONNU" | "STATUT_INCONNU";

// A business rule refused the input. `message` is French and can be shown as is.
export class ProspectionRuleError extends Error {
  code: ProspectionRuleCode;

  constructor(code: ProspectionRuleCode, message: string) {
    super(message);
    this.name = "ProspectionRuleError";
    this.code = code;
  }
}

export const CALL_RESULTS: ReadonlyArray<{ value: CallResult; label: string }> = [
  { value: "RDV_POSE", label: "RDV posé" },
  { value: "A_RAPPELER", label: "À rappeler" },
  { value: "ECHANGE_A_SUIVRE", label: "Échange, à suivre" },
  { value: "PAS_DE_REPONSE", label: "Pas de réponse" },
  { value: "MAUVAIS_CONTACT", label: "Mauvais contact" },
  { value: "ECARTER", label: "Écarter" },
];

export const DISCARD_REASON_LABELS: Record<DiscardReason, string> = {
  pas_interesse: "Pas intéressé",
  hors_cible: "Hors cible",
  numero_invalide: "Numéro invalide",
  injoignable: "Injoignable",
  deja_equipe: "Déjà équipé",
  transaction_perdue: "Transaction perdue",
  autre: "Autre",
};

export const CONTACT_QUALITY_LABELS: Record<ContactQuality, string> = {
  bon_interlocuteur: "Bon interlocuteur",
  mauvais_contact: "Mauvais contact",
  numero_invalide: "Numéro invalide",
};

// Values of `statut_prospection` written before the 6 statuses, read and
// translated on the fly. The 6 current statuses translate to themselves.
// An empty or unknown value reads as « À contacter ».
export const LEGACY_STATUS_MAP: Readonly<Record<string, { statut: ProspectionStatus; motif?: DiscardReason }>> = {
  "À travailler": { statut: "À contacter" },
  "À contacter": { statut: "À contacter" },
  "À prospecter": { statut: "À contacter" },
  "Tentative": { statut: "Tentative" },
  "En prospection": { statut: "Tentative" },
  "Contact établi": { statut: "Contact établi" },
  "Conversation": { statut: "Contact établi" },
  "À relancer": { statut: "À relancer" },
  "Ultérieur": { statut: "À relancer" },
  "À recycler": { statut: "À relancer" },
  "RDV posé": { statut: "RDV posé" },
  "Démo prévue": { statut: "RDV posé" },
  "RDV booké": { statut: "RDV posé" },
  "Opportunité": { statut: "RDV posé" },
  "Gagné": { statut: "RDV posé" },
  "Écarté": { statut: "Écarté" },
  "Pas intéressé": { statut: "Écarté", motif: "pas_interesse" },
  "Hors cible": { statut: "Écarté", motif: "hors_cible" },
  "Non qualifié": { statut: "Écarté", motif: "hors_cible" },
  "Perdu": { statut: "Écarté", motif: "autre" },
};

const MAX_ATTEMPTS = 5;
const PAUSE_AFTER_MAX_ATTEMPTS_DAYS = 30;
const FOLLOW_UP_DAYS = 3;
const CALLBACK_HOUR_PARIS = 9;
const PARIS_TIME_ZONE = "Europe/Paris";
const MAX_BUSINESS_DAYS = 3660;
const MISSED_MEETING_SOURCE = "meeting_no_show";
const WON_STATUS = "gagne"; // « Gagné », normalized
const CUSTOMER_LIFECYCLE_STAGE = "customer";

// Local cache columns that are fresher than the HubSpot copy in raw_data.
const LOCAL_COLUMNS = ["qualification_next_action_at", "qualification_source", "qualification_status", "prospecting_status"];

const BUCKET_ORDER: Record<QueueBucket, number> = { a_appeler: 0, plus_tard: 1, rdv_poses: 2, ecartes: 3 };

// ---------------------------------------------------------------------------
// Reading a record
// ---------------------------------------------------------------------------

export function readProspection(
  company: CompanyRecord | null | undefined,
  options: ReadProspectionOptions = {},
): ProspectionState {
  const p = recordProperties(company);
  const legacy = legacyStatus(p.statut_prospection);
  const flagged = legacyCallDiscard(p.statut_prospection, legacy, p.statut_de_lappel);
  const statut = flagged ? "Écarté" : legacy?.statut ?? "À contacter";

  return {
    statut,
    // HubSpot's callback date first, then the local date, then HubSpot's next activity.
    rappel: firstIsoDate(p.date_de_rappel, p.qualification_next_action_at, p.notes_next_activity_date),
    motif: asDiscardReason(p.motif_ecart) ?? flagged ?? legacy?.motif ?? null,
    tentatives: attemptCount(p.nb_tentatives),
    client: isCustomer(p, options),
    rdvManque: text(p.qualification_source) === MISSED_MEETING_SOURCE && statut === "À relancer",
  };
}

// ---------------------------------------------------------------------------
// Applying a call result
// ---------------------------------------------------------------------------

export function applyCallResult(state: ProspectionState, input: CallResultInput, now: Date): CallResultState {
  const nowMs = now.getTime();
  // The call handles the missed meeting. The marker is read from the local
  // `qualification_source` column, which toHubSpotProperties does not cover:
  // whoever writes the result must clear that column too, or the next read
  // brings the marker back.
  const base = { client: state.client, rdvManque: false };

  switch (input.resultat) {
    case "RDV_POSE":
      return { ...base, statut: "RDV posé", rappel: null, motif: null, tentatives: 0, qualiteContact: null };

    case "A_RAPPELER": {
      const rappel = futureDate(input.rappel, nowMs);
      if (!rappel) throw new ProspectionRuleError("RAPPEL_MANQUANT", "Indiquez la date de rappel convenue.");
      return { ...base, statut: "À relancer", rappel, motif: null, tentatives: 0, qualiteContact: null };
    }

    case "ECHANGE_A_SUIVRE": {
      const rappel = futureDate(input.rappel, nowMs) ?? businessDayAfterCalendarDays(now, FOLLOW_UP_DAYS);
      return { ...base, statut: "Contact établi", rappel, motif: null, tentatives: 0, qualiteContact: null };
    }

    case "PAS_DE_REPONSE": {
      const tentatives = Math.min(attemptCount(state.tentatives) + 1, MAX_ATTEMPTS);
      if (tentatives >= MAX_ATTEMPTS) {
        // Fifth unanswered call: pause the account for a month, the counter stays at 5.
        const rappel = businessDayAfterCalendarDays(now, PAUSE_AFTER_MAX_ATTEMPTS_DAYS);
        return { ...base, statut: "À relancer", rappel, motif: null, tentatives, qualiteContact: null };
      }
      return { ...base, statut: "Tentative", rappel: nextBusinessDay(now), motif: null, tentatives, qualiteContact: null };
    }

    case "MAUVAIS_CONTACT":
      return { ...base, statut: "À relancer", rappel: nextBusinessDay(now), motif: null, tentatives: 0, qualiteContact: "mauvais_contact" };

    case "ECARTER": {
      if (text(input.motif) === "") {
        throw new ProspectionRuleError("MOTIF_MANQUANT", "Choisissez un motif pour écarter ce compte.");
      }
      const motif = asDiscardReason(input.motif);
      if (!motif) throw new ProspectionRuleError("MOTIF_INVALIDE", "Ce motif d’écart n’existe pas.");
      return { ...base, statut: "Écarté", rappel: null, motif, tentatives: 0, qualiteContact: null };
    }

    default:
      throw new ProspectionRuleError("RESULTAT_INCONNU", "Résultat d’appel inconnu.");
  }
}

// ---------------------------------------------------------------------------
// Applying a manual edit
// ---------------------------------------------------------------------------

// Statuses that carry a callback date, and those whose attempt counter survives
// a manual edit (the account is still being chased by phone).
const STATUSES_WITH_DATE: readonly ProspectionStatus[] = ["Tentative", "Contact établi", "À relancer"];
const STATUSES_KEEPING_ATTEMPTS: readonly ProspectionStatus[] = ["Tentative", "À relancer"];

export function applyManualStatus(state: ProspectionState, input: ManualStatusInput, now: Date): ProspectionState {
  const statut = input.statut;
  if (!(PROSPECTION_STATUSES as readonly string[]).includes(statut)) {
    throw new ProspectionRuleError("STATUT_INCONNU", "Statut de prospection inconnu.");
  }
  // Same as a call result: the edit handles the missed meeting.
  const base = { client: state.client, rdvManque: false };
  const tentatives = STATUSES_KEEPING_ATTEMPTS.includes(statut) ? attemptCount(state.tentatives) : 0;
  const rappel = STATUSES_WITH_DATE.includes(statut) ? manualDate(state.rappel, input.rappel, now.getTime()) : null;
  const motif = statut === "Écarté" ? manualMotif(state, input.motif) : null;
  return { ...base, statut, rappel, motif, tentatives };
}

// undefined keeps the current date as is, even overdue: the user did not touch it.
function manualDate(current: string | null, value: string | null | undefined, nowMs: number): string | null {
  if (value === undefined) return current;
  return futureDate(value, nowMs);
}

// No motif supplied on an account already discarded keeps its current motif.
function manualMotif(state: ProspectionState, value: unknown): DiscardReason {
  if (text(value) === "") {
    if (state.statut === "Écarté" && state.motif) return state.motif;
    throw new ProspectionRuleError("MOTIF_MANQUANT", "Choisissez un motif pour écarter ce compte.");
  }
  const motif = asDiscardReason(value);
  if (!motif) throw new ProspectionRuleError("MOTIF_INVALIDE", "Ce motif d’écart n’existe pas.");
  return motif;
}

// HubSpot company properties to write for a state. Empty strings clear a field.
export function toHubSpotProperties(state: ProspectionState): Record<"statut_prospection" | "date_de_rappel" | "motif_ecart" | "nb_tentatives", string> {
  return {
    statut_prospection: state.statut,
    date_de_rappel: state.rappel ?? "",
    motif_ecart: state.motif ?? "",
    nb_tentatives: String(attemptCount(state.tentatives)),
  };
}

// ---------------------------------------------------------------------------
// Call queue
// ---------------------------------------------------------------------------

// null: customers are never in a work bucket, whatever their status.
export function queueBucket(state: ProspectionState, now: Date): QueueBucket | null {
  if (state.client) return null;
  if (state.statut === "RDV posé") return "rdv_poses";
  if (state.statut === "Écarté") return "ecartes";
  // A missed meeting stays at the top of the queue, whatever its callback date.
  if (state.statut === "À contacter" || state.rdvManque) return "a_appeler";
  const rappel = toMs(state.rappel);
  return Number.isFinite(rappel) && rappel > now.getTime() ? "plus_tard" : "a_appeler";
}

// Order inside « à appeler »: missed meetings, then overdue callbacks from the
// oldest, then « Contact établi », then « Tentative », then « À contacter ».
// Ties return 0 so a stable sort keeps the input order.
export function compareForQueue(a: ProspectionState, b: ProspectionState, now: Date): number {
  const bucketA = queueBucket(a, now);
  const bucketB = queueBucket(b, now);
  const orderA = bucketA === null ? 4 : BUCKET_ORDER[bucketA];
  const orderB = bucketB === null ? 4 : BUCKET_ORDER[bucketB];
  if (orderA !== orderB) return orderA - orderB;

  if (bucketA === "a_appeler") {
    const rankA = callRank(a, now);
    const rankB = callRank(b, now);
    if (rankA.rank !== rankB.rank) return rankA.rank - rankB.rank;
    return rankA.at - rankB.at;
  }
  if (bucketA === "plus_tard") return toMs(a.rappel) - toMs(b.rappel);
  return 0;
}

// ---------------------------------------------------------------------------
// Business days (Paris time, Monday to Friday, public holidays not handled)
// ---------------------------------------------------------------------------

// Next business day at 9:00 Paris. Friday, Saturday and Sunday give Monday.
export function nextBusinessDay(now: Date): string {
  return addBusinessDays(now, 1);
}

// `n` business days after today's Paris date, at 9:00 Paris.
// With n = 0: today at 9:00, or Monday when today is a weekend day.
export function addBusinessDays(now: Date, n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > MAX_BUSINESS_DAYS) {
    throw new RangeError(`addBusinessDays: n must be a whole number between 0 and ${MAX_BUSINESS_DAYS}, got ${n}`);
  }
  const today = parisDate(now.getTime());
  let day = Date.UTC(today.year, today.month - 1, today.day);
  let remaining = n;
  if (remaining === 0) return parisAtCallbackHour(skipWeekend(day));
  while (remaining > 0) {
    day += DAY_MS;
    if (!isWeekend(day)) remaining -= 1;
  }
  return parisAtCallbackHour(day);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

function recordProperties(company: CompanyRecord | null | undefined): Record<string, unknown> {
  if (!company || typeof company !== "object") return {};
  const merged: Record<string, unknown> = {
    ...(company.raw_data?.properties ?? {}),
    ...(company.properties ?? {}),
  };
  for (const column of LOCAL_COLUMNS) {
    const value = company[column];
    if (value !== undefined && value !== null && value !== "") merged[column] = value;
  }
  return merged;
}

function isCustomer(p: Record<string, unknown>, options: ReadProspectionOptions): boolean {
  if (options.hasWonDeal) return true;
  if (text(p.lifecyclestage).toLowerCase() === CUSTOMER_LIFECYCLE_STAGE) return true;
  return [p.statut_prospection, p.qualification_status, p.prospecting_status].some(value => normalize(text(value)) === WON_STATUS);
}

function callRank(state: ProspectionState, now: Date): { rank: number; at: number } {
  if (state.rdvManque) return { rank: 0, at: 0 };
  if (state.statut !== "À contacter") {
    const rappel = toMs(state.rappel);
    if (Number.isFinite(rappel) && rappel <= now.getTime()) return { rank: 1, at: rappel };
  }
  // « À relancer » without a date goes with the overdue callbacks, after the dated ones.
  if (state.statut === "À relancer") return { rank: 1, at: Number.MAX_SAFE_INTEGER };
  if (state.statut === "Contact établi") return { rank: 2, at: 0 };
  if (state.statut === "Tentative") return { rank: 3, at: 0 };
  return { rank: 4, at: 0 };
}

const EXACT_LEGACY = new Map(Object.entries(LEGACY_STATUS_MAP));
const NORMALIZED_LEGACY = new Map(
  Object.entries(LEGACY_STATUS_MAP).map(([value, target]) => [normalize(value), target]),
);

function legacyStatus(value: unknown) {
  const raw = text(value);
  if (!raw) return null;
  return EXACT_LEGACY.get(raw) ?? NORMALIZED_LEGACY.get(normalize(raw)) ?? null;
}

// Before the 6 statuses, accounts to discard were flagged in the call status
// (`statut_de_lappel`). Nothing writes it any more, but the flags are still in
// HubSpot and the old queue hid those accounts. Until they are migrated to
// « Écarté », read the flag as « Écarté » for an account the cockpit never
// touched: `statut_prospection` empty, unknown, or an old value that reads as
// « À contacter » (« À travailler », « À prospecter »). A current status is a
// choice made in the cockpit and always wins, so reactivating the account, or
// logging a call on it, overrides the old flag without touching the field.
// Several flags (HubSpot lists them with « ; ») give the motif of the first,
// in this order.
const LEGACY_CALL_STATUS_DISCARDS: readonly DiscardReason[] = ["pas_interesse", "hors_cible", "numero_invalide"];

function legacyCallDiscard(
  statutProspection: unknown,
  legacy: { statut: ProspectionStatus } | null,
  callStatus: unknown,
): DiscardReason | null {
  const raw = normalize(text(statutProspection));
  if (PROSPECTION_STATUSES.some(status => normalize(status) === raw)) return null;
  if (legacy && legacy.statut !== "À contacter") return null;
  const flags = text(callStatus).split(/[;,]/).map(flag => normalize(flag).replace(/[\s_-]+/g, "_"));
  return LEGACY_CALL_STATUS_DISCARDS.find(reason => flags.includes(reason)) ?? null;
}

function asDiscardReason(value: unknown): DiscardReason | null {
  const raw = text(value);
  return (DISCARD_REASONS as readonly string[]).includes(raw) ? (raw as DiscardReason) : null;
}

function attemptCount(value: unknown): number {
  const count = Math.floor(Number(text(value) || 0));
  return Number.isFinite(count) && count > 0 ? count : 0;
}

// Returns the normalized ISO date when the value is a valid date in the future.
// No value gives null; an invalid or past value is refused.
function futureDate(value: string | null | undefined, nowMs: number): string | null {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const ms = toMs(value);
  if (!Number.isFinite(ms)) throw new ProspectionRuleError("RAPPEL_INVALIDE", "La date de rappel n’est pas valide.");
  if (ms <= nowMs) throw new ProspectionRuleError("RAPPEL_PASSE", "La date de rappel doit être dans le futur.");
  return new Date(ms).toISOString();
}

function firstIsoDate(...values: unknown[]): string | null {
  for (const value of values) {
    const ms = toMs(value);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}

// Reads a millisecond timestamp (HubSpot sends them as strings) or an ISO date.
// A date-time without offset (a datetime-local input) is Paris time, whatever
// the server's time zone. A date alone stays UTC midnight, as HubSpot sends it.
// Anything outside the range of a JavaScript date gives NaN.
function toMs(value: unknown): number {
  if (value === undefined || value === null || value === "") return NaN;
  let ms: number;
  if (value instanceof Date) ms = value.getTime();
  else if (typeof value === "number") ms = value;
  else {
    const raw = String(value).trim();
    const numeric = Number(raw);
    const local = OFFSETLESS_DATE_TIME.exec(raw);
    if (!raw) ms = NaN;
    else if (Number.isFinite(numeric) && raw.length >= 12) ms = numeric;
    else if (local) ms = offsetlessParisMs(local);
    else ms = existingCalendarDay(raw) ? Date.parse(raw) : NaN;
  }
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : NaN;
}

// Refuses impossible components (month 13, 25:00, 31 November) instead of
// letting Date.UTC roll them over to another date.
function offsetlessParisMs(match: RegExpExecArray): number {
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(part => Number(part ?? 0));
  const millis = Number((match[7] ?? "0").padEnd(3, "0"));
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const check = new Date(wallClock);
  const valid = check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    && check.getUTCHours() === hour && check.getUTCMinutes() === minute && check.getUTCSeconds() === second;
  return valid ? parisWallClockToInstant(wallClock) : NaN;
}

// Date.parse rolls 30 February over to 2 March: refuse a day its month does not have.
function existingCalendarDay(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return true;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

const OFFSETLESS_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?$/;
const MAX_DATE_MS = 8.64e15;

// Calendar days later, moved to Monday when it falls on a weekend, at 9:00 Paris.
function businessDayAfterCalendarDays(now: Date, days: number): string {
  const today = parisDate(now.getTime());
  return parisAtCallbackHour(skipWeekend(Date.UTC(today.year, today.month - 1, today.day + days)));
}

// `day` is a UTC midnight standing for a Paris calendar date.
function isWeekend(day: number): boolean {
  const weekday = new Date(day).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function skipWeekend(day: number): number {
  let current = day;
  while (isWeekend(current)) current += DAY_MS;
  return current;
}

function parisAtCallbackHour(day: number): string {
  const date = new Date(day);
  const wallClock = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), CALLBACK_HOUR_PARIS);
  return new Date(parisWallClockToInstant(wallClock)).toISOString();
}

// `wallClock` holds Paris clock values written as if they were UTC.
function parisWallClockToInstant(wallClock: number): number {
  // Two passes settle the offset on daylight saving days. A time in the spring
  // gap moves one hour later; the repeated autumn hour gives its second (winter) occurrence.
  const first = wallClock - parisOffsetMs(wallClock);
  return wallClock - parisOffsetMs(first);
}

const PARIS_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: PARIS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parisParts(ms: number): Record<string, number> {
  const parts: Record<string, number> = {};
  for (const part of PARIS_FORMAT.formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return parts;
}

function parisDate(ms: number): { year: number; month: number; day: number } {
  const parts = parisParts(ms);
  return { year: parts.year, month: parts.month, day: parts.day };
}

function parisOffsetMs(ms: number): number {
  const p = parisParts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

function text(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
