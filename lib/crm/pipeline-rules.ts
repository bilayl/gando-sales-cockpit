// Gabarit commun des pipelines de transactions de gando.pro.
// Fichier sans aucun import, pour être testé directement (tests/pipeline-rules.test.mjs).

export type Offer = "flex" | "swift" | "custom";

// open : étape ordinaire · won : étape gagnée (une seule) · lost : étape perdue (une seule,
// accessible depuis toute étape).
export type StageKind = "open" | "won" | "lost";

export type PipelineStage = {
  key: string;
  label: string;
  kind: StageKind;
  // Offres pour lesquelles l'étape est sautée.
  skippedForOffers?: Offer[];
};

export const DEFAULT_STAGES: readonly PipelineStage[] = [
  { key: "rdv_pose", label: "RDV posé", kind: "open" },
  { key: "demo_api_teste", label: "Démo / API testé", kind: "open" },
  { key: "contrat_signe", label: "Contrat signé", kind: "open", skippedForOffers: ["flex"] },
  { key: "caution_creee", label: "Caution créée", kind: "won" },
  { key: "perdu", label: "Perdu", kind: "lost" },
];

export function isStageSkipped(stage: PipelineStage, offer: Offer): boolean {
  return stage.skippedForOffers?.includes(offer) ?? false;
}

// Les étapes qu'une transaction de cette offre traverse, dans l'ordre.
export function stagesForOffer(stages: readonly PipelineStage[], offer: Offer): PipelineStage[] {
  return stages.filter(stage => !isStageSkipped(stage, offer));
}

// ---------------------------------------------------------------------------
// Étape technique HubSpot
// ---------------------------------------------------------------------------

// Les pipelines gando.pro vivent dans un seul pipeline HubSpot « technique » (gando.pro) qui n'a que
// trois étapes : Ouvert, Gagné, Perdu. L'étape fine (gando_etape) reste dans un champ à part.
export type TechnicalStage = "ouvert" | "gagne" | "perdu";

export function technicalStage(stage: PipelineStage | StageKind): TechnicalStage {
  const kind = typeof stage === "string" ? stage : stage.kind;
  return kind === "won" ? "gagne" : kind === "lost" ? "perdu" : "ouvert";
}

// ---------------------------------------------------------------------------
// Déplacements et offre
// ---------------------------------------------------------------------------

export const MESSAGE_CLOSED = "Une transaction gagnée ou perdue ne se déplace plus.";
export const MESSAGE_FLEX_SKIPPED = "En Flex, l'étape Contrat signé est sautée.";
export const MESSAGE_FLEX_MOVE_FIRST = "Déplacez d'abord la transaction : en Flex, l'étape Contrat signé est sautée.";

export type RuleCheck = { ok: true } | { ok: false; message: string };

// Les déplacements d'une transaction gando.pro. Les autres sont libres, en avant comme en arrière
// (Contrat signé est facultatif pour toutes les offres). Le motif de « Perdu » se vérifie à part.
export function canMove({ from, to, offer }: { from: PipelineStage; to: PipelineStage; offer: Offer | null | undefined }): RuleCheck {
  if (from.kind === "won" || from.kind === "lost") return { ok: false, message: MESSAGE_CLOSED };
  if (offer && isStageSkipped(to, offer)) return { ok: false, message: MESSAGE_FLEX_SKIPPED };
  return { ok: true };
}

// Changer l'offre d'une transaction gando.pro : refusé quand elle est déjà à une étape que la
// nouvelle offre saute (Flex alors qu'elle est à Contrat signé).
export function canChangeOffer({ stage, offer }: { stage: PipelineStage | null | undefined; offer: Offer }): RuleCheck {
  if (stage && isStageSkipped(stage, offer)) return { ok: false, message: MESSAGE_FLEX_MOVE_FIRST };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Mention de rendez-vous d'une carte
// ---------------------------------------------------------------------------

export type MeetingInput = {
  start: string | number | Date | null | undefined;
  outcome?: string | null;
};

export type MeetingMention =
  | { kind: "planifie"; at: string }
  | { kind: "a_reprogrammer" }
  | { kind: "a_confirmer" };

const PARIS = "Europe/Paris";

function toTime(value: string | number | Date | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value : /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

type ParisParts = { year: string; month: string; day: string; weekday: string; hour: string; minute: string };

function parisParts(time: number): ParisParts {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: PARIS, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), weekday: get("weekday"), hour: get("hour"), minute: get("minute") };
}

// Le jour calendaire à Paris, « 2026-12-16 » : se compare tel quel (minuit, heure de Paris, y compris
// aux changements d'heure).
function parisDay(time: number): string {
  const { year, month, day } = parisParts(time);
  return `${year}-${month}-${day}`;
}

const OPEN_OUTCOMES = ["", "SCHEDULED", "UNREVIEWED"];
const FAILED_OUTCOMES = ["NO_SHOW", "CANCELED"];
const outcomeOf = (meeting: MeetingInput) => (meeting.outcome ?? "").trim().toUpperCase();

// Ce que la carte dit du rendez-vous, dans cet ordre :
//  1. un rendez-vous à venir (résultat vide, SCHEDULED ou UNREVIEWED) : « planifie », le plus proche ;
//  2. sinon, si le dernier rendez-vous est un NO_SHOW ou annulé : « a_reprogrammer » ;
//  3. sinon, une transaction à RDV posé sans aucun rendez-vous, dès le lendemain de sa création
//     (minuit, heure de Paris) : « a_confirmer » ;
//  4. sinon rien.
export function meetingMention({ stageKey, createdAt, meetings, now }: {
  stageKey: string;
  createdAt: string | number | Date | null | undefined;
  meetings: MeetingInput[];
  now: string | number | Date;
}): MeetingMention | null {
  const nowTime = toTime(now);
  if (nowTime === null) return null;
  const dated = meetings
    .map(meeting => ({ time: toTime(meeting.start), outcome: outcomeOf(meeting) }))
    .filter((meeting): meeting is { time: number; outcome: string } => meeting.time !== null);

  const upcoming = dated
    .filter(meeting => OPEN_OUTCOMES.includes(meeting.outcome) && meeting.time > nowTime)
    .sort((a, b) => a.time - b.time)[0];
  if (upcoming) return { kind: "planifie", at: new Date(upcoming.time).toISOString() };

  const last = [...dated].sort((a, b) => b.time - a.time)[0];
  if (last && FAILED_OUTCOMES.includes(last.outcome)) return { kind: "a_reprogrammer" };

  const created = toTime(createdAt);
  if (stageKey === "rdv_pose" && meetings.length === 0 && created !== null && parisDay(nowTime) > parisDay(created)) {
    return { kind: "a_confirmer" };
  }
  return null;
}

// « RDV mer. 16/12 à 11 h 00 », heure de Paris (le libellé de la maquette).
export function formatMeetingLabel(at: string | number | Date): string {
  const time = toTime(at);
  if (time === null) return "";
  const { weekday, day, month, hour, minute } = parisParts(time);
  return `RDV ${weekday} ${day}/${month} à ${hour} h ${minute}`;
}

// « RDV prévu le 17/12/2026 à 14:00 », heure de Paris : le prochain pas écrit dans HubSpot (hs_next_step).
export function formatNextStep(at: string | number | Date): string {
  const time = toTime(at);
  if (time === null) return "";
  const { day, month, year, hour, minute } = parisParts(time);
  return `RDV prévu le ${day}/${month}/${year} à ${hour}:${minute}`;
}
