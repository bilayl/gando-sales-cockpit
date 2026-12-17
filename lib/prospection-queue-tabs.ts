// Les cinq onglets de la file de l'écran Prospection et leur paramètre d'adresse (`work`).
//
// Le paquet de chaque entreprise vient du module des statuts (queueBucket, lib/crm/prospection.ts) :
// ce fichier ne calcule aucune règle, il range les paquets dans les onglets et traduit les anciennes
// valeurs de l'adresse. Pas d'import à l'exécution (les tests le chargent seul).

import type { QueueBucket } from "./crm/prospection";

export const QUEUE_TABS = ["a_appeler", "plus_tard", "rdv_poses", "ecartes", "tous"] as const;
export type QueueTab = (typeof QUEUE_TABS)[number];

export const DEFAULT_QUEUE_TAB: QueueTab = "a_appeler";

// Libellé et sous-titre de chaque onglet, dans l'ordre d'affichage.
export const QUEUE_TAB_TEXTS: Readonly<Record<QueueTab, { label: string; description: string }>> = {
  a_appeler: { label: "À appeler", description: "À traiter maintenant" },
  plus_tard: { label: "Plus tard", description: "Rappel déjà planifié" },
  rdv_poses: { label: "RDV posés", description: "Passés en transaction" },
  ecartes: { label: "Écartés", description: "À ne plus prospecter" },
  tous: { label: "Tous", description: "Tout le segment" },
};

// Valeurs que le paramètre `work` avait avant cette refonte : on les lit encore pour ne pas
// casser les liens enregistrés.
const LEGACY_WORK_VALUES: Readonly<Record<string, QueueTab>> = {
  ACTIONABLE: "a_appeler",
  OPPORTUNITY: "rdv_poses",
  SNOOZED: "plus_tard",
  EXCLUDED: "ecartes",
  ALL: "tous",
};

// La valeur du paramètre `work` : une valeur d'aujourd'hui, ou une ancienne traduite. null si elle
// n'est ni l'une ni l'autre (l'écran retombe alors sur l'onglet par défaut).
export function readQueueTab(raw: string | null | undefined): QueueTab | null {
  if (!raw) return null;
  if ((QUEUE_TABS as readonly string[]).includes(raw)) return raw as QueueTab;
  return Object.hasOwn(LEGACY_WORK_VALUES, raw) ? LEGACY_WORK_VALUES[raw] : null;
}

// Un onglet montre les entreprises de son paquet ; « Tous » montre tout, y compris les clients
// (qui n'ont aucun paquet).
export function inQueueTab(tab: QueueTab, bucket: QueueBucket | null): boolean {
  return tab === "tous" || bucket === tab;
}

export function countQueueTabs(buckets: ReadonlyArray<QueueBucket | null>): Record<QueueTab, number> {
  const counts: Record<QueueTab, number> = { a_appeler: 0, plus_tard: 0, rdv_poses: 0, ecartes: 0, tous: buckets.length };
  for (const bucket of buckets) {
    if (bucket !== null) counts[bucket] += 1;
  }
  return counts;
}
