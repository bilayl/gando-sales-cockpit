export type PipelineReviewRow = {
  id: string; title: string; company: string; owner: string | null;
  stage: string; pipeline: string; probability: number | null;
  amount: number | null; annual: number | null; contribution: number | null;
  source: string | null; volume: number | null; closeDate: string | null;
  nextStep: string | null; dueAt: string | null; blockers: string[];
  href: string | null; roomHref: string | null; crm: boolean;
};

export function weighted(annual: number | null, probability: number | null) {
  return annual === null || probability === null ? null : annual * probability;
}
export function actionStatus(row: Pick<PipelineReviewRow, "nextStep" | "dueAt">, now: number) {
  if (!row.nextStep) return "missing";
  if (!row.dueAt || !Number.isFinite(Date.parse(row.dueAt))) return "undated";
  if (Date.parse(row.dueAt) < now) return "late";
  if (Date.parse(row.dueAt) <= now + 7 * 86400000) return "week";
  return "planned";
}
