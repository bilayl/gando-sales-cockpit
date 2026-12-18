export type ReviewMeta = {
  annualOverride: number | null;
  launchDate: string | null;
  closeOverride: string | null;
  firstActivation: string | null;
  rampMonths: number;
  ownerOverride: string | null;
  action: string | null;
  actionDue: string | null;
  actionOwner: string | null;
  actionResult: string | null;
  actionDone: boolean;
  blocker: string | null;
  parentId: string | null;
  qualification: "auto" | "include" | "exclude";
};
export type PipelineReviewRow = {
  id: string; title: string; company: string; owner: string | null;
  stage: string; pipeline: string; probability: number | null;
  amount: number | null; annual: number | null; contribution: number | null;
  source: string | null; volume: number | null; closeDate: string | null;
  nextStep: string | null; dueAt: string | null; blockers: string[];
  href: string | null; roomHref: string | null; crm: boolean;
  lifecycle?: "open" | "signed" | "lost"; signedAt?: string | null;
  companyId?: string | null; crmStageKey?: string | null;
  meta?: ReviewMeta; suggestion?: string | null;
};
export const emptyMeta: ReviewMeta = {
  annualOverride:null,closeOverride:null,launchDate:null,firstActivation:null,rampMonths:3,ownerOverride:null,
  action:null,actionDue:null,actionOwner:null,actionResult:null,actionDone:false,
  blocker:null,parentId:null,qualification:"auto",
};
export const normalize = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function classifyStage(stage:string, closedWon=false, closed=false): "open" | "signed" | "lost" {
  const s=normalize(stage);
  if (/\b(perdu|lost|hors cible|pas interesse|pas interesse|annule|refuse)\b/.test(s)) return "lost";
  if (closedWon || /\b(gagne|signed|signe|closed won|caution creee|compte cree)\b/.test(s)) return "signed";
  return closed ? "lost" : "open";
}
export function qualified(row:PipelineReviewRow) {
  if(row.lifecycle && row.lifecycle!=="open") return false;
  if(row.meta?.qualification==="exclude") return false;
  if(row.meta?.qualification==="include") return true;
  return /(^sd0[1-5]$|discovery|demo|api teste|propos|propal|propale|negoci|qualifi|decision|contract sent|presentation|rdv pose|appointment scheduled)/.test(normalize(row.stage));
}
export function included(row:PipelineReviewRow) {return qualified(row)&&!row.meta?.parentId}
export function weighted(annual:number|null,probability:number|null) {
  return annual===null||probability===null||!Number.isFinite(annual)||!Number.isFinite(probability)||probability<0||probability>1?null:annual*probability;
}
export function actionStatus(row:Pick<PipelineReviewRow,"nextStep"|"dueAt">, now:number) {
  if (!row.nextStep) return "missing";
  if (!row.dueAt || !Number.isFinite(Date.parse(row.dueAt))) return "undated";
  if (Date.parse(row.dueAt)<now) return "late";
  if (Date.parse(row.dueAt)<=now+7*86400000) return "week";
  return "planned";
}
export function stageRank(stage:string){
  const s=normalize(stage);
  if(/sd05|negoci|contract sent/.test(s))return 5;
  if(/sd04|propos|propal|propale|decision/.test(s))return 4;
  if(/sd03|demo|api teste|presentation/.test(s))return 3;
  if(/sd02|discovery|qualifi/.test(s))return 2;
  if(/sd01|rdv pose|appointment scheduled/.test(s))return 1;
  return 0;
}
export type Scenario="prudent"|"central"|"optimiste";
export function monthKey(date:string|null|undefined) {
  if(!date)return null;
  const d=new Date(date);return Number.isFinite(d.getTime())?d.getUTCFullYear()*12+d.getUTCMonth():null;
}
export function forecast(row:PipelineReviewRow, month:string, scenario:Scenario="central") {
  if(row.meta?.parentId||row.meta?.qualification==="exclude"||(!included(row)&&row.lifecycle!=="signed"))return null;
  if(row.annual===null||!Number.isFinite(row.annual)||row.annual<0)return null;
  const signed=row.lifecycle==="signed";
  const launch=monthKey(row.meta?.firstActivation||row.meta?.launchDate), closing=monthKey(signed?row.signedAt||row.closeDate:row.closeDate), target=monthKey(month);
  if(launch===null||target===null||(!signed&&closing===null)||(!signed&&row.probability===null))return null;
  if(!signed&&closing!==null&&launch<closing)return null;
  const delta=target-launch-(!signed&&scenario==="prudent"?1:0);
  if(delta<0)return 0;
  const p=signed?1:Math.max(0,Math.min(1,(row.probability??0)+(scenario==="prudent"?-.15:scenario==="optimiste"?.15:0)));
  return row.annual/12*Math.min(1,(delta+1)/Math.max(1,row.meta?.rampMonths??3))*p;
}
export function monthSeries(now:Date, count:number){
  return Array.from({length:count},(_,i)=>new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+i+1,1)).toISOString().slice(0,10));
}
export function totalKnown(values:(number|null|undefined)[]) {
  const valid=values.filter((v):v is number=>typeof v==="number"&&Number.isFinite(v));
  return valid.length?valid.reduce((sum,n)=>sum+n,0):null;
}
export type ReviewSnapshot={id:string;created_at:string;created_by:string;rows:PipelineReviewRow[]};
export function snapshotDelta(previous:PipelineReviewRow[], current:PipelineReviewRow[]){
  const before=previous.filter(included), after=current.filter(included);
  const old=new Map(before.map(r=>[r.id,r])), next=new Map(after.map(r=>[r.id,r]));
  const added=after.filter(r=>!old.has(r.id)),removed=before.filter(r=>!next.has(r.id)),retained=after.filter(r=>old.has(r.id));
  const sum=(rows:PipelineReviewRow[])=>totalKnown(rows.map(r=>r.annual))??0;
  return {newCount:added.length,signed:current.filter(r=>r.lifecycle==="signed"&&old.has(r.id)).length,
    progressed:retained.filter(r=>stageRank(r.stage)>stageRank(old.get(r.id)!.stage)).length,
    postponed:retained.filter(r=>r.closeDate&&old.get(r.id)?.closeDate&&Date.parse(r.closeDate)>Date.parse(old.get(r.id)!.closeDate!)).length,
    prior:sum(before),current:sum(after),added:sum(added),removed:-sum(removed),
    revised:retained.reduce((s,r)=>s+(r.annual??0)-(old.get(r.id)?.annual??0),0)};
}
