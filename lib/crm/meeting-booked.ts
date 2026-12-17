// Règles de la fenêtre « Rendez-vous posé » (components/meeting-booked-dialog.tsx),
// ouverte depuis la fenêtre de fin d'appel quand le résultat est « RDV posé » :
// ce que la fenêtre contrôle, ce qu'elle envoie, dans quel ordre, et ce qu'elle
// répond à l'utilisateur.
//
// Fonctions pures : pas de React, pas de fetch (les appels réseau sont passés
// en paramètre), pas d'horloge cachée (l'instant courant est toujours un paramètre).
//
// Les trois routes de la chaîne :
//   1. POST /api/crm/segments/[listId]/pipeline  (TR-3, idempotente)
//   2. POST /api/crm/deals                       (TR-4)
//   3. POST /api/companies/[id]/status           (epic 1, résultat RDV_POSE)
// Tout ce que l'on suppose de la forme de leurs réponses est lu à un seul
// endroit (readPipeline, readPipelineList, readDealOutcome), pour qu'un écart
// avec la route réelle se corrige là et nulle part ailleurs.

import { contactLabel, defaultContactId, type CallResultPayload, type ContactRecord } from "./call-result-form";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MeetingFormValues = {
  date: string;        // valeur d'un <input type="date"> : « 2026-12-17 », "" si vide
  time: string;        // valeur d'un <input type="time"> : « 14:00 », "" si vide
  contactId: string;   // "" tant qu'aucun contact n'est choisi
  pipelineId: string;  // "" tant qu'aucun pipeline n'est choisi (session « Toutes les entreprises »)
  note: string;
};

export type MeetingField = "date" | "time" | "contact" | "pipeline" | "note";

// Un message sous un champ. `waiting` : le champ attend seulement sa valeur
// (message neutre) ; sinon l'utilisateur a saisi une valeur refusée (message rouge).
export type MeetingFieldError = { message: string; waiting: boolean };

export type MeetingPipeline = { id: string; name: string };

export type MeetingContext = {
  // Contacts de l'entreprise ; null tant qu'ils se chargent.
  contacts: ContactRecord[] | null;
  // Session lancée sur « Toutes les entreprises » : le pipeline se choisit dans la fenêtre.
  pipelineChoice: boolean;
  // Pipelines proposés dans ce cas ; null tant qu'ils se chargent.
  pipelines: MeetingPipeline[] | null;
};

export type MeetingCheck =
  | {
      ok: true;
      startAt: string;                 // ISO, l'heure saisie est l'heure de Paris
      contact: ContactRecord;
      pipeline: MeetingPipeline | null; // celui choisi dans la fenêtre, sinon null (pipeline du segment)
      statusNote: string;              // note du résultat d'appel : « RDV le 17/12/2026 à 14:00 avec … »
    }
  | { ok: false; errors: Partial<Record<MeetingField, MeetingFieldError>> };

export const NO_CONTACT_MESSAGE = "Ajoutez un contact à l’entreprise avant de poser le rendez-vous.";

const PARIS_TIME_ZONE = "Europe/Paris";
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// ---------------------------------------------------------------------------
// Date et heure de Paris
// ---------------------------------------------------------------------------

const PARIS_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: PARIS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parisClock(ms: number) {
  const parts: Record<string, string> = {};
  for (const part of PARIS_CLOCK.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute) };
}

// La date du jour à Paris, au format d'un <input type="date"> : « 2026-12-17 ».
export function parisToday(now: Date): string {
  const { year, month, day } = parisClock(now.getTime());
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
}

const DATE_INPUT = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_INPUT = /^(\d{2}):(\d{2})$/;

// « 2026-12-17 » + « 14:00 » (heure de Paris) → l'instant correspondant, en ISO.
// null si la date n'existe pas (31 novembre), si l'heure n'existe pas (le saut
// de l'heure d'été) ou si une valeur est vide. À l'heure répétée de l'automne,
// c'est la première occurrence.
export function parisInputToIso(date: string, time: string): string | null {
  const d = DATE_INPUT.exec(String(date ?? "").trim());
  const t = TIME_INPUT.exec(String(time ?? "").trim());
  if (!d || !t) return null;
  const [year, month, day] = d.slice(1, 4).map(Number);
  const [hour, minute] = t.slice(1, 3).map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  // Paris est à UTC+2 l'été, UTC+1 l'hiver : l'heure saisie ne peut venir que de l'un des deux.
  for (const offset of [2, 1]) {
    const candidate = wallClock - offset * HOUR_MS;
    const back = parisClock(candidate);
    if (back.year === year && back.month === month && back.day === day && back.hour === hour && back.minute === minute) {
      return new Date(candidate).toISOString();
    }
  }
  return null;
}

function isClockTime(time: string): boolean {
  const match = TIME_INPUT.exec(time);
  return Boolean(match) && Number(match![1]) < 24 && Number(match![2]) < 60;
}

// « 2026-12-17 » → « 17/12/2026 »
export function formatDateInput(date: string): string {
  const match = DATE_INPUT.exec(String(date ?? "").trim());
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

// « Yann Le Goff · Gérant » ; sans fonction, le nom seul.
export function meetingContactLabel(contact: ContactRecord): string {
  const jobTitle = String(contact.properties?.jobtitle ?? "").trim();
  return jobTitle ? `${contactLabel(contact)} · ${jobTitle}` : contactLabel(contact);
}

// « Yann Le Goff (Gérant) » : la forme utilisée dans la note.
function meetingContactSummary(contact: ContactRecord): string {
  const jobTitle = String(contact.properties?.jobtitle ?? "").trim();
  return jobTitle ? `${contactLabel(contact)} (${jobTitle})` : contactLabel(contact);
}

// Le contact présélectionné : celui qui vient d'être appelé, sinon le premier.
export function defaultMeetingContactId(
  contacts: ContactRecord[],
  calledContactId?: string | null,
  calledPhone?: string | null,
): string {
  if (!contacts.length) return "";
  return defaultContactId(contacts, calledContactId, calledPhone) || String(contacts[0].id);
}

// ---------------------------------------------------------------------------
// Formulaire
// ---------------------------------------------------------------------------

export function emptyMeetingForm(note = ""): MeetingFormValues {
  return { date: "", time: "", contactId: "", pipelineId: "", note };
}

// La note du résultat d'appel : « RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant). » puis la note saisie.
export function meetingStatusNote(date: string, time: string, contact: ContactRecord | null, note: string): string {
  const who = contact ? ` avec ${meetingContactSummary(contact)}` : "";
  const base = `RDV le ${formatDateInput(date)} à ${time}${who}.`;
  const typed = note.trim();
  return typed ? `${base} ${typed}` : base;
}

// La route du résultat d'appel refuse une note de plus de 20 000 caractères
// (MAX_NOTE_LENGTH de lib/crm/status-change.ts : un test garde les deux valeurs égales).
export const MAX_STATUS_NOTE_LENGTH = 20000;
export const NOTE_TOO_LONG_MESSAGE = "La note est trop longue.";

// Ce que l'utilisateur peut encore taper : la limite de la route moins le préfixe
// « RDV le 17/12/2026 à 14:00 avec Yann Le Goff (Gérant). » et l'espace qui suit.
// La date et l'heure ont toujours la même longueur (jj/mm/aaaa, hh:mm) : seuls le
// contact choisi et son poste font varier le préfixe.
export function meetingNoteMaxLength(contact: ContactRecord | null): number {
  const prefix = meetingStatusNote("2000-01-01", "00:00", contact, "");
  return Math.max(0, MAX_STATUS_NOTE_LENGTH - prefix.length - 1);
}

export function checkMeetingForm(values: MeetingFormValues, context: MeetingContext, now: Date): MeetingCheck {
  const errors: Partial<Record<MeetingField, MeetingFieldError>> = {};
  const date = values.date.trim();
  const time = values.time.trim();

  // La date, puis l'heure. Une heure n'est jugée que si la date est valable.
  let startAt: string | null = null;
  if (!date) {
    errors.date = { message: "Choisissez une date.", waiting: true };
  } else if (parisInputToIso(date, "12:00") === null) {
    // Midi existe tous les jours : seule une date impossible (31 novembre) ou mal formée donne null.
    errors.date = { message: "Cette date n’est pas valide.", waiting: false };
  } else if (date < parisToday(now)) {
    errors.date = { message: "La date ne peut pas être dans le passé.", waiting: false };
  }

  if (!time) {
    errors.time = { message: "Choisissez une heure.", waiting: true };
  } else if (!isClockTime(time)) {
    errors.time = { message: "Cette heure n’est pas valide.", waiting: false };
  } else if (!errors.date) {
    startAt = parisInputToIso(date, time);
    if (startAt === null) {
      errors.time = { message: "Cette heure n’existe pas ce jour-là (changement d’heure).", waiting: false };
    } else if (Date.parse(startAt) < Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS) {
      // La minute en cours reste permise : « maintenant » n'est pas dans le passé.
      errors.time = { message: "L’heure ne peut pas être dans le passé.", waiting: false };
    }
  }

  // Le contact.
  let contact: ContactRecord | null = null;
  if (context.contacts === null) {
    errors.contact = { message: "Chargement des contacts…", waiting: true };
  } else if (context.contacts.length === 0) {
    errors.contact = { message: NO_CONTACT_MESSAGE, waiting: false };
  } else {
    contact = context.contacts.find(item => String(item.id) === values.contactId) ?? null;
    if (!contact) errors.contact = { message: "Choisissez un contact.", waiting: true };
  }

  // Le pipeline, seulement quand la session n'en a pas.
  let pipeline: MeetingPipeline | null = null;
  if (context.pipelineChoice) {
    pipeline = context.pipelines?.find(item => item.id === values.pipelineId) ?? null;
    if (!pipeline) {
      errors.pipeline = { message: context.pipelines === null ? "Chargement des pipelines…" : "Choisissez un pipeline.", waiting: true };
    }
  }

  // La note envoyée avec le résultat d'appel doit passer la route : la limite du champ
  // suit le contact choisi, mais un contact changé après coup peut allonger le préfixe.
  const statusNote = contact === null ? "" : meetingStatusNote(date, time, contact, values.note);
  if (statusNote.length > MAX_STATUS_NOTE_LENGTH) errors.note = { message: NOTE_TOO_LONG_MESSAGE, waiting: false };

  if (Object.keys(errors).length > 0 || startAt === null || contact === null) return { ok: false, errors };
  return { ok: true, startAt, contact, pipeline, statusNote };
}

// ---------------------------------------------------------------------------
// Ce que les routes répondent (la seule lecture de leur forme)
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function pipelineFrom(value: unknown): MeetingPipeline | null {
  const record = asRecord(value);
  if (!record) return null;
  const id = asText(record.id) || asText(record.pipelineId);
  if (!id) return null;
  const name = asText(record.name) || asText(record.label) || asText(record.pipelineName) || asText(record.pipelineLabel);
  return { id, name };
}

// Réponse de POST /api/crm/segments/[listId]/pipeline : { pipeline: { id, name } },
// ou { pipelineId, pipelineName }, ou { id, name }.
export function readPipeline(body: unknown): MeetingPipeline | null {
  const record = asRecord(body);
  if (!record) return null;
  return pipelineFrom(record.pipeline) ?? pipelineFrom(record);
}

// Réponse de GET /api/crm/pipelines : une liste, ou { pipelines: [...] } / { results: [...] }.
export function readPipelineList(body: unknown): MeetingPipeline[] {
  const record = asRecord(body);
  const list = Array.isArray(body) ? body : Array.isArray(record?.pipelines) ? record.pipelines : Array.isArray(record?.results) ? record.results : [];
  return list.map(pipelineFrom).filter((item): item is MeetingPipeline => item !== null);
}

export type DealOutcome = {
  created: boolean;            // true : nouvelle transaction ; false : la transaction ouverte existait déjà
  dealId: string | null;
  pipelineName: string | null;
};

// Réponse de POST /api/crm/deals. Le drapeau « créée / existante » se lit dans
// `created` (booléen), sinon dans `existing` / `alreadyExists`, sinon dans
// `status`, sinon dans le code HTTP (201 : créée).
export function readDealOutcome(body: unknown, httpStatus: number): DealOutcome {
  const record = asRecord(body) ?? {};
  const deal = asRecord(record.deal);
  let created: boolean;
  if (typeof record.created === "boolean") created = record.created;
  else if (record.existing === true || record.alreadyExists === true) created = false;
  else if (record.existing === false || record.alreadyExists === false) created = true;
  else if (record.status === "existing") created = false;
  else if (record.status === "created") created = true;
  else created = httpStatus === 201;
  return {
    created,
    dealId: asText(deal?.id) || asText(record.dealId) || asText(record.id) || null,
    pipelineName: asText(record.pipelineName) || asText(asRecord(record.pipeline)?.name) || asText(deal?.pipelineName) || null,
  };
}

// ---------------------------------------------------------------------------
// La chaîne d'appels
// ---------------------------------------------------------------------------

export type MeetingApi = {
  // TR-3. Rend le pipeline du segment, en le créant s'il n'existe pas encore : la route
  // veut le nom du segment dans le corps (400 sans nom).
  ensureSegmentPipeline: (listId: string, name: string) => Promise<MeetingPipeline>;
  // TR-4. Crée la transaction, ou rend la transaction ouverte de l'entreprise dans ce pipeline.
  createDeal: (input: { companyId: string; contactId: string; pipelineId: string; startAt: string }) => Promise<DealOutcome>;
  // Epic 1. Enregistre le résultat d'appel « RDV posé ».
  saveStatus: (companyId: string, payload: CallResultPayload) => Promise<unknown>;
};

export type MeetingBooking = {
  companyId: string;
  contactId: string;
  startAt: string;
  statusNote: string;
  // Le pipeline : celui du segment de la session, ou celui choisi dans la fenêtre.
  pipeline: { kind: "segment"; listId: string; name?: string } | { kind: "chosen"; id: string; name: string };
};

export type MeetingBooked = {
  created: boolean;
  pipelineName: string;
  dealId: string | null;
};

export type MeetingStep = "pipeline" | "deal" | "status";

// Une étape a échoué. À l'étape « status », la transaction existe déjà : `deal` la décrit.
export class MeetingStepError extends Error {
  step: MeetingStep;
  deal: DealOutcome | null;
  constructor(step: MeetingStep, message: string, deal: DealOutcome | null = null) {
    super(message);
    this.name = "MeetingStepError";
    this.step = step;
    this.deal = deal;
  }
}

export const STATUS_AFTER_DEAL_MESSAGE = "Transaction créée, mais le résultat de l’appel n’est pas enregistré. Réessayez.";

function messageOf(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

// Le message quand la transaction existe mais que le résultat d'appel n'a pas été
// enregistré : le texte habituel, suivi de la raison donnée par la route quand elle en donne une
// (session expirée, erreur HubSpot, note refusée…).
export function statusAfterDealMessage(reason: unknown): string {
  const detail = messageOf(reason, "").trim();
  if (!detail) return STATUS_AFTER_DEAL_MESSAGE;
  return `${STATUS_AFTER_DEAL_MESSAGE} ${/[.!?…]$/.test(detail) ? detail : `${detail}.`}`;
}

// Pose le rendez-vous : pipeline du segment (si besoin), transaction, résultat d'appel.
// Rien n'est enregistré avant la transaction : si elle échoue, la fenêtre peut
// être rouverte telle quelle. Le cache des pipelines de segment (clé : listId)
// évite de rappeler TR-3 à chaque rendez-vous de la session.
export async function bookMeeting(
  booking: MeetingBooking,
  api: MeetingApi,
  segmentPipelines: Map<string, MeetingPipeline> = new Map(),
): Promise<MeetingBooked> {
  let pipeline: MeetingPipeline;
  if (booking.pipeline.kind === "chosen") {
    pipeline = { id: booking.pipeline.id, name: booking.pipeline.name };
  } else {
    const known = segmentPipelines.get(booking.pipeline.listId);
    if (known) {
      pipeline = known;
    } else {
      try {
        pipeline = await api.ensureSegmentPipeline(booking.pipeline.listId, booking.pipeline.name ?? "");
      } catch (reason) {
        throw new MeetingStepError("pipeline", messageOf(reason, "Impossible de préparer le pipeline du segment."));
      }
      if (!pipeline.name && booking.pipeline.name) pipeline = { ...pipeline, name: booking.pipeline.name };
      segmentPipelines.set(booking.pipeline.listId, pipeline);
    }
  }

  let deal: DealOutcome;
  try {
    deal = await api.createDeal({ companyId: booking.companyId, contactId: booking.contactId, pipelineId: pipeline.id, startAt: booking.startAt });
  } catch (reason) {
    throw new MeetingStepError("deal", messageOf(reason, "Impossible de créer la transaction."));
  }

  try {
    await api.saveStatus(booking.companyId, {
      resultat: "RDV_POSE",
      contactId: booking.contactId,
      note: booking.statusNote,
    });
  } catch (reason) {
    throw new MeetingStepError("status", statusAfterDealMessage(reason), deal);
  }

  return { created: deal.created, pipelineName: deal.pipelineName || pipeline.name, dealId: deal.dealId };
}

// Le message de confirmation une fois tout enregistré.
export function meetingConfirmation(result: Pick<MeetingBooked, "created" | "pipelineName">, companyName: string): string {
  if (result.created) {
    return result.pipelineName
      ? `Transaction créée dans ${result.pipelineName}. Réservez le créneau dans Brevo.`
      : "Transaction créée. Réservez le créneau dans Brevo.";
  }
  return `Rendez-vous rattaché à la transaction ouverte de ${companyName || "l’entreprise"}.`;
}
