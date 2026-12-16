// What the prospection screens show for a company: its place in the work list,
// a priority label, the reason and the next action.
//
// The place and the order come from the status module (lib/crm/prospection.ts,
// queueBucket and compareForQueue). This file only words them: it reads the
// state the module returns and adds no rule of its own.

import { DISCARD_REASON_LABELS, queueBucket, type ProspectionState, type QueueBucket } from "./crm/prospection";

// The work filters of the Prospection screen (and of its `work` URL parameter).
export type ProspectionBucket = "ACTIONABLE" | "OPPORTUNITY" | "SNOOZED" | "EXCLUDED";

export type CompanyProspectionDecision = {
  // null: a customer, which belongs to no work list (it only shows under « Tous »).
  bucket: ProspectionBucket | null;
  priorityLabel: string;
  reason: string;
  suggestion: string;
};

const WORK_BUCKET: Record<QueueBucket, ProspectionBucket> = {
  a_appeler: "ACTIONABLE",
  rdv_poses: "OPPORTUNITY",
  plus_tard: "SNOOZED",
  ecartes: "EXCLUDED",
};

export function workBucket(state: ProspectionState, now: Date | number): ProspectionBucket | null {
  const bucket = queueBucket(state, toDate(now));
  return bucket === null ? null : WORK_BUCKET[bucket];
}

export function describeProspection(state: ProspectionState, now: Date | number = Date.now()): CompanyProspectionDecision {
  const bucket = workBucket(state, now);

  if (state.client) {
    return { bucket, priorityLabel: "Client", reason: "Compte déjà client", suggestion: "Ne pas appeler" };
  }

  switch (bucket) {
    case "EXCLUDED":
      return {
        bucket,
        priorityLabel: "Écarté",
        reason: state.motif ? `Écarté : ${DISCARD_REASON_LABELS[state.motif]}` : "Compte écarté de la prospection",
        suggestion: "Ne pas appeler",
      };
    case "OPPORTUNITY":
      return { bucket, priorityLabel: "RDV posé", reason: "RDV posé : sorti de la prospection active", suggestion: "Préparer le RDV / deal" };
    case "SNOOZED":
      return { bucket, priorityLabel: "À échéance", reason: "Prochaine action planifiée dans le futur", suggestion: "Attendre la prochaine relance" };
    default:
      break;
  }

  // « À appeler »: the labels follow the order of the queue.
  if (state.rdvManque) {
    return {
      bucket,
      priorityLabel: "P1 · RDV manqué",
      reason: "Prospect absent au rendez-vous — le SDR doit rappeler pour reprogrammer",
      suggestion: "Rappeler le prospect absent pour reprogrammer",
    };
  }
  if (state.statut !== "À contacter" && state.rappel) {
    return { bucket, priorityLabel: "P2 · Relance", reason: "Rappel arrivé à échéance", suggestion: "Rappeler maintenant" };
  }
  if (state.statut === "À relancer") {
    return { bucket, priorityLabel: "P2 · Relance", reason: "À relancer, sans date de rappel", suggestion: "Rappeler maintenant" };
  }
  if (state.statut === "Contact établi") {
    return { bucket, priorityLabel: "P3 · Contacté", reason: "Contact établi, prochaine action à qualifier", suggestion: "Qualifier la prochaine étape" };
  }
  if (state.statut === "Tentative") {
    const attempts = state.tentatives;
    return {
      bucket,
      priorityLabel: "P4 · Recontact",
      reason: attempts > 0 ? `${attempts} tentative${attempts > 1 ? "s" : ""} sans réponse` : "Tentative précédente sans conversion",
      suggestion: "Retenter l'appel",
    };
  }
  return { bucket, priorityLabel: "P5 · À contacter", reason: "Compte à contacter", suggestion: "Effectuer le prochain appel" };
}

function toDate(now: Date | number) {
  return now instanceof Date ? now : new Date(now);
}
