"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarCheck, CalendarClock, ChartNoAxesCombined, RefreshCw, Rocket, Search, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter } from "@/components/ui/dialog";
import { PageHeader } from "@/components/cockpit/page-header";
import { emptyMeta, emptyEconomic, reviewEconomics, included, qualified, weighted, actionStatus, forecast, monthSeries, totalKnown, snapshotDelta, type PipelineReviewRow,type ReviewMeta,type ReviewSnapshot,type Scenario,type ReviewEconomicInput } from "@/lib/pipeline-review";
const euro=(v:number|null|undefined)=>v==null?"—":new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR",maximumFractionDigits:0}).format(v);
const date=(v:string|null|undefined)=>v&&Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat("fr-FR",{day:"numeric",month:"short",year:"numeric",timeZone:"Europe/Paris"}).format(new Date(v)):"—";
const statusLabels={missing:"Action manquante",undated:"Sans échéance",late:"En retard",week:"Cette semaine",planned:"Planifiée"};
const selectClass="h-9 rounded-md border border-input bg-background px-2.5 text-sm";
const labelClass="grid gap-1.5 text-xs font-medium";
const inputDay=(s:string|null|undefined)=>s?.slice(0,10)||"";
const urgent=(r:PipelineReviewRow,now:number)=>["missing","undated","late"].includes(actionStatus(r,now));
const metric=(rows:PipelineReviewRow[],key:"annual"|"contribution")=>totalKnown(rows.map(r=>r[key]));
type Tab="overview"|"review"|"activation";
type AccountOption={id:string;name:string;company:string;count:number};
const economicFields:ReadonlyArray<{key:keyof ReviewEconomicInput;label:string;step?:string}>= [
  {key:"eligibleMonthly",label:"Locations éligibles / mois",step:"1"},{key:"adoptionPercent",label:"Adoption (%)"},
  {key:"averageDeposit",label:"Caution moyenne (€)"},{key:"ratePercent",label:"Tarif Gando (%)"},
  {key:"partnerPercent",label:"Marge partenaire (%)"},{key:"subscription",label:"Abonnement / mois (€)"},
  {key:"collectionRevenue",label:"Frais d’encaissement / mois (€)"},{key:"insurancePercent",label:"Assurance (%)"},
  {key:"paymentPercent",label:"PSP (%)"},{key:"paymentFixed",label:"PSP fixe / caution (€)"},
  {key:"royalty",label:"Redevance / caution (€)"},{key:"lossPercent",label:"Pertes résiduelles (%)"},
];

function Metric({label,value,detail}:{label:string;value:string;detail:string}){
  return <Card className="p-4"><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{detail}</p></Card>;
}
function RowStatus({row,now}:{row:PipelineReviewRow;now:number}){
  const s=actionStatus(row,now);return <span className={"inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] "+(urgent(row,now)?"bg-amber-500/10 text-amber-700 dark:text-amber-300":"bg-muted text-muted-foreground")}><CalendarClock className="size-3"/>{statusLabels[s]}</span>;
}
export function PipelineReview(){
  const [rows,setRows]=useState<PipelineReviewRow[]>([]),[snapshots,setSnapshots]=useState<ReviewSnapshot[]>([]),[accounts,setAccounts]=useState<AccountOption[]>([]);
  const [loading,setLoading]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[limited,setLimited]=useState(false),[updated,setUpdated]=useState("");
  const [tab,setTab]=useState<Tab>("overview"),[query,setQuery]=useState(""),[owner,setOwner]=useState(""),[pipeline,setPipeline]=useState(""),[filter,setFilter]=useState("all"),[sort,setSort]=useState("priority");
  const [horizon,setHorizon]=useState(6),[scenario,setScenario]=useState<Scenario>("central"),[page,setPage]=useState(1);
  const [edit,setEdit]=useState<PipelineReviewRow|null>(null),[draft,setDraft]=useState<ReviewMeta>({...emptyMeta}),[saveError,setSaveError]=useState(""),[saving,setSaving]=useState(false);
  const [syncTask,setSyncTask]=useState(false);
  const [snapshotOpen,setSnapshotOpen]=useState(false),[historyId,setHistoryId]=useState<string|null>(null);
  const now=updated?Date.parse(updated):0;
  const draftEconomics=draft.model?reviewEconomics(draft.model):null;
  const load=useCallback(async()=>{
    setLoading(true);setError("");
    try{const response=await fetch("/api/deals/pipeline-review",{cache:"no-store"}),data=await response.json();
      if(!response.ok)throw new Error(data.message||data.error||"Chargement impossible");
      setRows(data.rows);setAccounts(data.accounts||[]);setSnapshots(data.snapshots||[]);setUpdated(data.generatedAt);setLimited(Boolean(data.limited));
    }catch(e){setError(e instanceof Error?e.message:"Chargement impossible");}finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);
  const owners=[...new Set(rows.map(r=>r.owner).filter((x):x is string=>!!x))].sort();
  const pipelines=[...new Set(rows.map(r=>r.pipeline))].sort();
  const scoped=useMemo(()=>rows.filter(r=>(!owner||(owner==="__none"? !r.owner:r.owner===owner))&&(!pipeline||r.pipeline===pipeline)&&(!query.trim()||[r.title,r.company,r.stage,r.nextStep,r.owner].join(" ").toLowerCase().includes(query.trim().toLowerCase()))),[rows,owner,pipeline,query]);
  const deals=scoped.filter(included),signed=scoped.filter(r=>r.lifecycle==="signed"),excluded=scoped.filter(r=>r.lifecycle==="open"&&!included(r));
  const visible=(tab==="activation"?signed:filter==="excluded"?excluded:deals.filter(r=>filter==="urgent"?urgent(r,now):filter==="week"?actionStatus(r,now)==="week":filter==="unpriced"?r.annual===null:filter==="undated"?!r.meta?.launchDate||!r.closeDate:filter==="unassigned"?!r.owner:true)).sort((a,b)=>sort==="revenue"?(b.annual??-1)-(a.annual??-1):sort==="close"?(Date.parse(a.closeDate||"")||Infinity)-(Date.parse(b.closeDate||"")||Infinity):Number(urgent(b,now))-Number(urgent(a,now))||(weighted(b.annual,b.probability)??-1)-(weighted(a.annual,a.probability)??-1)||a.company.localeCompare(b.company));
  const pageCount=Math.max(1,Math.ceil(visible.length/25)),currentPage=Math.min(page,pageCount);
  const months=monthSeries(new Date(now||Date.now()),horizon);
  const forecastRows=[...deals,...signed.filter(r=>!r.meta?.parentId&&r.meta?.qualification!=="exclude")];
  const forecastValues=months.map(month=>totalKnown(forecastRows.map(r=>forecast(r,month,scenario))));
  const max=Math.max(1,...forecastValues.map(n=>n??0));
  const forecastKnown=forecastRows.filter(r=>forecast(r,months[0],scenario)!==null).length;
  const priced=deals.filter(r=>r.annual!==null).length,active=signed.filter(r=>!!r.actualActivation),pending=signed.filter(r=>!r.actualActivation);
  const delays=active.filter(r=>r.signedAt&&r.actualActivation&&r.activationSource==="Gando").map(r=>Math.max(0,Math.round((Date.parse(r.actualActivation!)-Date.parse(r.signedAt!))/86400000)));
  const last=snapshots[0],delta=last?snapshotDelta(last.rows,rows):null;
  const detail=snapshots.find(s=>s.id===historyId);
  const stageGroups=[...new Set(deals.map(r=>r.stage))].map(stage=>{const group=deals.filter(r=>r.stage===stage);return {stage,count:group.length,value:metric(group,"annual")};}).sort((a,b)=>(b.value??-1)-(a.value??-1));
  const stageMax=Math.max(1,...stageGroups.map(s=>s.value??0));
  function openEdit(row:PipelineReviewRow){
    setEdit(row);setDraft({...emptyMeta,...row.meta,action:row.meta?.action??null,actionDue:row.meta?.actionDue??null,actionOwner:row.meta?.actionOwner??row.owner});
    setSaveError("");setNotice("");setSyncTask(false);
  }
  function change<K extends keyof ReviewMeta>(key:K,value:ReviewMeta[K]){setDraft(prev=>({...prev,[key]:value}));}
  async function send(body:unknown){
    setSaving(true);setSaveError("");setNotice("");
    try{const response=await fetch("/api/deals/pipeline-review",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),data=await response.json();
      if(!response.ok)throw new Error(data.message||data.error||"Enregistrement impossible");
      setEdit(null);setSnapshotOpen(false);setNotice("Enregistré dans le Cockpit.");await load();
    }catch(e){setSaveError(e instanceof Error?e.message:"Enregistrement impossible");}finally{setSaving(false);}
  }
  return <div className="mx-auto max-w-[1680px] px-4 py-6 lg:px-7">
    <PageHeader eyebrow="Deals · Closing" title="Pipeline review" description="Prioriser les opportunités, prévoir les revenus et suivre le passage à l’usage." actions={<Button variant="outline" disabled={loading} onClick={()=>void load()}><RefreshCw className={loading?"animate-spin":""}/>Actualiser</Button>}/>
    <div className="mt-5 flex gap-1 overflow-x-auto border-b border-border">
      {([{id:"overview",label:"Vue d’ensemble",icon:ChartNoAxesCombined},{id:"review",label:"Revue hebdomadaire",icon:CalendarCheck},{id:"activation",label:"Activation",icon:Rocket}] as const).map(t=><button key={t.id} type="button" onClick={()=>{setTab(t.id);setPage(1);setFilter("all");}} className={"flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium "+(tab===t.id?"border-primary text-primary":"border-transparent text-muted-foreground hover:text-foreground")}><t.icon className="size-4"/>{t.label}</button>)}
    </div>
    {error&&<p role="alert" className="mt-4 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}{updated?" · Dernières données affichées.":""}</p>}
    {limited&&<p className="mt-4 text-xs text-amber-600">Lecture partielle : les totaux peuvent être incomplets.</p>}
    {notice&&<p role="status" className="mt-3 text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
    {loading&&!updated?<p className="py-16 text-center text-sm text-muted-foreground">Chargement des opportunités…</p>:!updated?null:<>
      {tab!=="review"&&<div className="my-4 flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground"/><Input className="h-9 pl-9" placeholder="Rechercher une entreprise…" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></div>
        <select aria-label="Commercial" className={selectClass} value={owner} onChange={e=>{setOwner(e.target.value);setPage(1);}}><option value="">Tous les responsables</option><option value="__none">Non assigné</option>{owners.map(v=><option key={v}>{v}</option>)}</select>
        <select aria-label="Pipeline" className={selectClass} value={pipeline} onChange={e=>{setPipeline(e.target.value);setPage(1);}}><option value="">Tous les pipelines</option>{pipelines.map(v=><option key={v}>{v}</option>)}</select>
      </div>}
      {tab==="overview"&&<>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="CA annualisé potentiel" value={euro(metric(deals,"annual"))} detail={priced+"/"+deals.length+" opportunités chiffrées · régime établi"}/>
          <Metric label="CA annualisé pondéré" value={euro(totalKnown(deals.map(r=>weighted(r.annual,r.probability))))} detail="Potentiel × probabilité de signature"/>
          <Metric label="Contribution annualisée" value={euro(metric(deals,"contribution"))} detail={deals.filter(r=>r.contribution!==null).length+" simulations · hors coûts non modélisés"}/>
          <Metric label="Actions à sécuriser" value={String(deals.filter(r=>urgent(r,now)).length)} detail="Sans action, sans échéance ou en retard"/>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[1.65fr_1fr]">
          <Card className="min-w-0 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-sm font-semibold">Forecast commercial</h2><p className="text-xs text-muted-foreground">CA mensuel pondéré après activation</p></div><div className="flex gap-2">
              <select aria-label="Horizon" className={selectClass} value={horizon} onChange={e=>setHorizon(Number(e.target.value))}>{[3,6,12].map(n=><option key={n} value={n}>{n} mois</option>)}</select>
              <select aria-label="Scénario" className={selectClass} value={scenario} onChange={e=>setScenario(e.target.value as Scenario)}><option value="central">Central</option><option value="prudent">Prudent</option><option value="optimiste">Optimiste</option></select>
            </div></div>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{euro(totalKnown(forecastValues))}</p>
            {forecastKnown?<div className="mt-4 flex h-36 items-end gap-2 overflow-x-auto">{months.map((m,i)=><div key={m} className="flex h-full min-w-9 flex-1 flex-col items-center justify-end gap-1"><span className="text-[10px] tabular-nums">{forecastValues[i]===null?"—":Math.round((forecastValues[i]??0)/1000*10)/10+"k"}</span><div title={euro(forecastValues[i])} className="w-full max-w-12 rounded-t bg-primary/80" style={{height:Math.max(1,(forecastValues[i]??0)/max*95)+"px"}}/><span className="text-[10px] text-muted-foreground">{new Date(m).toLocaleDateString("fr-FR",{month:"short",timeZone:"UTC"})}</span></div>)}</div>:<div className="mt-5 flex h-32 items-center justify-center rounded-lg border border-dashed border-border px-6 text-center text-xs text-muted-foreground">Renseignez le potentiel et les dates de closing / activation pour construire le forecast.</div>}
            <p className="mt-3 text-[11px] text-muted-foreground">{forecastKnown}/{forecastRows.length} deals inclus dans le forecast. Les estimations sans calendrier sont exclues. Scénario prudent : −15 points et +1 mois pour les deals ouverts ; optimiste : +15 points.</p>
          </Card>
          <Card className="p-4"><h2 className="text-sm font-semibold">Potentiel par étape</h2><div className="mt-3 max-h-56 space-y-3 overflow-y-auto">{stageGroups.map(s=><div key={s.stage}><div className="mb-1 flex justify-between gap-2 text-xs"><span>{s.stage} <span className="text-muted-foreground">· {s.count}</span></span><strong className="tabular-nums">{euro(s.value)}</strong></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:Math.max(0,(s.value??0)/stageMax*100)+"%"}}/></div></div>)}{!stageGroups.length&&<p className="text-xs text-muted-foreground">Aucun deal qualifié.</p>}</div><p className="mt-3 text-[11px] text-muted-foreground">{excluded.length} deals hors qualification ou rattachés, non comptés.</p></Card>
        </div>
      </>}
      {tab==="review"&&<div className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Revue de l’équipe</h2><p className="text-xs text-muted-foreground">Périmètre global · {last?"Dernière revue : "+date(last.created_at):"Première revue à enregistrer"}</p></div><Button disabled={loading||limited||!!error||saving} onClick={()=>{setSaveError("");setSnapshotOpen(true);}}><CalendarCheck/>Clôturer la revue</Button></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Nouvelles opportunités" value={delta?String(delta.newCount):"—"} detail="Depuis la dernière revue"/><Metric label="Deals signés / gagnés" value={delta?String(delta.signed):"—"} detail="Sortis vers l’activation"/><Metric label="Deals avancés" value={delta?String(delta.progressed):"—"} detail="Progression d’étape"/><Metric label="Closings reportés" value={delta?String(delta.postponed):"—"} detail="Échéances repoussées"/></div>
        <div className="grid gap-3 lg:grid-cols-2"><Card className="p-4"><h2 className="mb-3 text-sm font-semibold">Évolution du potentiel</h2>{delta?([["Pipeline précédent",delta.prior],["Nouveaux deals",delta.added],["Révisions",delta.revised],["Sorties",delta.removed],["Pipeline actuel",delta.current]] as const).map(([label,v])=><div key={label} className="flex justify-between border-b border-border/60 py-2 text-sm last:border-0"><span className="text-muted-foreground">{label}</span><strong className="tabular-nums">{euro(v)}</strong></div>):<p className="text-sm text-muted-foreground">Enregistrez la première revue pour créer la référence.</p>}</Card><Card className="p-4"><h2 className="mb-3 text-sm font-semibold">Historique des revues</h2>{snapshots.length?snapshots.map(s=><button key={s.id} onClick={()=>setHistoryId(s.id)} className="flex w-full items-center justify-between gap-2 border-b border-border/60 py-2 text-left text-sm hover:text-primary last:border-0"><span>{date(s.created_at)} <span className="block text-xs text-muted-foreground">{s.rows.filter(included).length} opportunités · {s.created_by}</span></span><strong>{euro(metric(s.rows.filter(included),"annual"))}</strong></button>):<p className="text-sm text-muted-foreground">Aucune revue enregistrée.</p>}</Card></div>
      </div>}
      {tab==="activation"&&<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Deals signés / gagnés" value={String(signed.length)} detail="CRM et Deal Rooms"/><Metric label="Première caution à confirmer" value={String(pending.length)} detail="Date réelle non renseignée"/><Metric label="Activations confirmées" value={String(active.length)} detail={active.filter(r=>r.activationSource==="Gando").length+" rapprochées Gando · "+active.filter(r=>r.activationSource==="Déclarée").length+" déclarées"}/><Metric label="Délai moyen" value={delays.length?Math.round(delays.reduce((a,b)=>a+b,0)/delays.length)+" j":"—"} detail="Référence signature / CRM → activation Gando"/></div>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-semibold">{tab==="activation"?"Suivi des activations":tab==="review"?"Engagements à revoir":"Opportunités"} <span className="text-xs font-normal text-muted-foreground">({tab==="review"?rows.filter(included).length:visible.length})</span></h2></div>
      {tab!=="review"&&<div className="flex gap-2">{tab==="overview"&&<select aria-label="Filtre" className={selectClass} value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}><option value="all">Qualifiées</option><option value="urgent">Actions à sécuriser</option><option value="week">Cette semaine</option><option value="unpriced">À chiffrer</option><option value="undated">Dates à définir</option><option value="unassigned">Non assignées</option><option value="excluded">Hors périmètre / liées ({excluded.length})</option></select>}<select aria-label="Tri" className={selectClass} value={sort} onChange={e=>{setSort(e.target.value);setPage(1);}}><option value="priority">Priorité</option><option value="revenue">CA annuel</option><option value="close">Closing</option></select></div>}</div>
      <Card className="mt-3 overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="border-b border-border bg-muted/30 text-xs text-muted-foreground"><tr>{["Entreprise / responsable","Étape", "CA mensuel","CA annuel / pondéré",tab==="activation"?"Activation":"Closing / activation","Next step / échéance","Blocages",""].map((h,i)=><th key={i} className="px-3 py-3 font-medium">{h}</th>)}</tr></thead><tbody>
      {(tab==="review"?rows.filter(included).sort((a,b)=>Number(urgent(b,now))-Number(urgent(a,now))).slice((page-1)*25,page*25):visible.slice((currentPage-1)*25,currentPage*25)).map(r=><tr key={r.id} className="border-b border-border/60 align-top last:border-0 hover:bg-muted/20">
        <td className="max-w-56 px-3 py-3"><button onClick={()=>openEdit(r)} className="text-left font-semibold hover:text-primary">{r.company}</button><p className="mt-0.5 text-xs text-muted-foreground">{r.owner||"Non assigné"} · {r.pipeline}</p>{r.meta?.parentId&&<p className="text-[11px] text-muted-foreground">Volume rattaché</p>}</td>
        <td className="px-3 py-3"><span className="rounded-md bg-muted px-1.5 py-1 text-xs">{r.stage}</span><p className="mt-1 text-xs text-muted-foreground">{r.probability===null?"—":Math.round(r.probability*100)+" %"}</p></td>
        <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums">{euro(r.annual===null?null:r.annual/12)}</td>
        <td className="whitespace-nowrap px-3 py-3"><p className="font-semibold tabular-nums">{r.annual===null?"À chiffrer":euro(r.annual)}</p><p className="text-xs text-muted-foreground">{euro(weighted(r.annual,r.probability))} pondéré</p><p className="text-[10px] text-muted-foreground">{r.source}</p></td>
        <td className="whitespace-nowrap px-3 py-3 text-xs"><p>{tab==="activation"?date(r.actualActivation):date(r.closeDate)}</p><p className="mt-1 text-muted-foreground">Prévu : {date(r.meta?.launchDate)}</p>{tab==="activation"&&<p className="mt-1 text-muted-foreground">{r.actualActivation?(r.activationSource==="Gando"?"Gando · "+r.activationCount+" caution(s)":"Déclarée"):r.meta?.accountId?"Compte lié · aucune caution":"Compte à rapprocher"}</p>}</td>
        <td className="min-w-44 max-w-64 px-3 py-3"><p className="text-xs font-medium">{r.nextStep||"À définir"}</p><div className="mt-1 flex flex-wrap items-center gap-1"><RowStatus row={r} now={now}/><span className="text-[10px] text-muted-foreground">{date(r.dueAt)}</span></div>{r.meta?.actionResult&&<p className="mt-1 text-[11px] text-muted-foreground">{r.meta.actionResult}</p>}</td>
        <td className="max-w-44 px-3 py-3 text-xs text-muted-foreground">{r.blockers.join(" · ")||"—"}</td>
        <td className="whitespace-nowrap px-3 py-3"><Button size="sm" variant="ghost" onClick={()=>openEdit(r)} aria-label={"Modifier "+r.company}><PencilLine/></Button>{r.roomHref&&<Link className="inline-flex items-center gap-1 text-xs font-medium text-primary" href={r.roomHref}>Deal <ArrowUpRight className="size-3"/></Link>}</td>
      </tr>)}
      {!(tab==="review"?rows.filter(included).length:visible.length)&&<tr><td colSpan={8} className="p-10 text-center text-sm text-muted-foreground">Aucune opportunité pour ces filtres.</td></tr>}
      </tbody></table></div><div className="flex items-center justify-between border-t border-border/60 px-3 py-2 text-xs text-muted-foreground"><span>Page {tab==="review"?page:currentPage} / {tab==="review"?Math.max(1,Math.ceil(rows.filter(included).length/25)):pageCount}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={(tab==="review"?page:currentPage)<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>Précédent</Button><Button variant="outline" size="sm" disabled={(tab==="review"?page:currentPage)>=(tab==="review"?Math.max(1,Math.ceil(rows.filter(included).length/25)):pageCount)} onClick={()=>setPage(p=>p+1)}>Suivant</Button></div></div></Card>
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">Sources : HubSpot et Deal Rooms Supabase. Les montants sont des estimations HT, pas du CA comptabilisé. Les premières cautions proviennent des start_at du compte Gando explicitement associé ; les dates déclarées manuellement sont identifiées. Dernière lecture : {date(updated)}.</p>
    </>}
    <Dialog open={!!edit} onOpenChange={v=>{if(!v&&!saving)setEdit(null);}}><DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>{edit?.company}</DialogTitle><DialogDescription>Modifier le pilotage commercial sans écraser les données du CRM.</DialogDescription></DialogHeader>
      {edit&&<form className="space-y-4" onSubmit={e=>{e.preventDefault();void send({kind:"meta",id:edit.id,meta:draft,syncTask,expectedTaskId:edit.crmTaskId??null});}}>
        <div className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-xs"><div>Potentiel actuel <strong className="block text-base">{euro(edit.annual)}</strong></div><div>Source <strong className="block">{edit.source||"Non chiffré"}</strong>{edit.roomHref&&<Link className="text-primary" href={edit.roomHref}>Ouvrir le deal</Link>}</div></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>Qualification<select className={selectClass} value={draft.qualification} onChange={e=>change("qualification",e.target.value as ReviewMeta["qualification"])}><option value="auto">Automatique selon l’étape</option><option value="include">Inclure comme qualifié</option><option value="exclude">Exclure de la revue</option></select></label>
          <label className={labelClass}>Responsable (Cockpit)<Input value={draft.ownerOverride||""} placeholder={edit.owner||"Non assigné"} onChange={e=>change("ownerOverride",e.target.value||null)}/></label>
          <label className={labelClass}>CA annuel HT estimé (€)<Input disabled={!!draft.model} type="number" min="0" max="1000000000" step="0.01" value={draft.annualOverride??""} placeholder={draft.model?"Calculé par le modèle":edit.annual===null?"À chiffrer":String(edit.annual)} onChange={e=>change("annualOverride",e.target.value===""?null:Number(e.target.value))}/></label>
          <label className={labelClass}>Montée en charge (mois)<Input type="number" required min="1" max="12" value={draft.rampMonths} onChange={e=>change("rampMonths",Number(e.target.value))}/></label>
          <label className={labelClass}>Closing prévu (Cockpit)<Input type="date" value={inputDay(draft.closeOverride)} onChange={e=>change("closeOverride",e.target.value||null)}/></label>
          <label className={labelClass}>Activation prévue<Input type="date" value={inputDay(draft.launchDate)} onChange={e=>change("launchDate",e.target.value||null)}/></label>
          {edit.lifecycle==="signed"&&<><label className={labelClass+" sm:col-span-2"}>Compte Gando (rapprochement exact)<select className={selectClass} value={draft.accountId||""} onChange={e=>setDraft(p=>({...p,accountId:e.target.value||null,firstActivation:e.target.value?null:p.firstActivation}))}><option value="">Aucun compte associé</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}{a.company&&a.company!==a.name?" · "+a.company:""} · {a.count} caution(s) · {a.id.slice(-6)}</option>)}</select></label>{!draft.accountId&&<label className={labelClass}>Première caution (déclarative)<Input type="date" max={new Date().toISOString().slice(0,10)} value={inputDay(draft.firstActivation)} onChange={e=>change("firstActivation",e.target.value||null)}/></label>}</>}
          <label className={labelClass}>Volume inclus dans un autre deal<select className={selectClass} value={draft.parentId||""} onChange={e=>change("parentId",e.target.value||null)}><option value="">Aucun rattachement</option>{rows.filter(r=>r.id!==edit.id&&r.lifecycle!=="lost"&&!r.meta?.parentId&&(qualified(r)||r.lifecycle==="signed")).sort((a,b)=>a.company.localeCompare(b.company)).map(r=><option key={r.id} value={r.id}>{r.company} · {r.title}</option>)}</select></label>
        </div>
        <div className="border-t border-border pt-3"><div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Modèle économique</h3><Button type="button" size="sm" variant="outline" onClick={()=>setDraft(p=>({...p,model:p.model?null:{...emptyEconomic,...edit.sourceModel},annualOverride:p.model?p.annualOverride:null}))}>{draft.model?"Revenir à la source":"Chiffrer le deal"}</Button></div>
        {draft.model?<div className="mt-3 space-y-3"><div className="grid gap-3 sm:grid-cols-2">{economicFields.map(f=><label key={f.key} className={labelClass}>{f.label}<Input type="number" min="0" max={f.key.endsWith("Percent")?100:1000000000} step={f.step||"0.01"} placeholder="Non renseigné" value={draft.model?.[f.key]??""} onChange={e=>{const value=e.target.value===""?null:Number(e.target.value);setDraft(p=>({...p,model:p.model?{...p.model,[f.key]:value}:null}));}}/></label>)}</div><div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-3 text-xs"><div>Activations / mois<strong className="block text-base">{draftEconomics?Math.round(draftEconomics.volume):"—"}</strong></div><div>CA annuel HT<strong className="block text-base">{euro(draftEconomics?.annual)}</strong></div><div>Contribution annuelle<strong className="block text-base">{euro(draftEconomics?.contribution)}</strong></div></div><p className="text-xs text-muted-foreground">Saisissez 0 si le poste ne s’applique pas. La contribution reste inconnue tant que les coûts ne sont pas tous renseignés.</p></div>:<p className="mt-2 text-xs text-muted-foreground">Le modèle SD04 ou le potentiel CRM sont repris automatiquement. Vous pouvez saisir un modèle détaillé sans modifier le document commercial.</p>}</div>
        <div className="border-t border-border pt-3"><h3 className="mb-3 text-sm font-semibold">Engagement commercial</h3><div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass+" sm:col-span-2"}>Next step<Input value={draft.action||""} placeholder={edit.nextStep||edit.suggestion||"Prochaine action concrète"} maxLength={500} onChange={e=>setDraft(p=>({...p,action:e.target.value||null,actionDone:false}))}/></label>
          <label className={labelClass}>Responsable de l’action<Input value={draft.actionOwner||""} onChange={e=>change("actionOwner",e.target.value||null)}/></label>
          <label className={labelClass}>Échéance<Input type="date" value={inputDay(draft.actionDue)} onChange={e=>change("actionDue",e.target.value||null)}/></label>
          <label className={labelClass+" sm:col-span-2"}>Résultat attendu<Input value={draft.actionResult||""} onChange={e=>change("actionResult",e.target.value||null)}/></label>
          <label className={labelClass+" sm:col-span-2"}>Blocage<Input value={draft.blocker||""} onChange={e=>change("blocker",e.target.value||null)}/></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.actionDone} onChange={e=>change("actionDone",e.target.checked)}/> Engagement terminé</label>
        </div></div>
        {edit.crm&&<label className="flex items-start gap-2 rounded-lg border border-border p-3 text-xs"><input type="checkbox" className="mt-0.5" checked={syncTask} onChange={e=>setSyncTask(e.target.checked)}/><span><strong className="block">Synchroniser avec HubSpot</strong>{edit.crmTaskId?"Mettre à jour la tâche ouverte : "+(edit.crmTaskTitle||edit.crmTaskId):"Créer une tâche pour le propriétaire CRM."} La synchronisation est déclenchée uniquement si cette option est cochée.</span></label>}<p className="text-xs text-muted-foreground">Les engagements sont partagés dans le Cockpit. Pour modifier les hypothèses détaillées, utilisez le SD04 du deal.</p>
        {saveError&&<p role="alert" className="text-sm text-destructive">{saveError}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={()=>setEdit(null)}>Annuler</Button><Button disabled={saving||limited||!!error} type="submit">{saving?"Enregistrement…":syncTask?"Enregistrer et synchroniser":"Enregistrer"}</Button></DialogFooter>
      </form>}
    </DialogContent></Dialog>
    <Dialog open={snapshotOpen} onOpenChange={v=>{if(!saving)setSnapshotOpen(v);}}><DialogContent><DialogHeader><DialogTitle>Clôturer la revue</DialogTitle><DialogDescription>Enregistrer une photographie de l’ensemble des opportunités qualifiées et des deals signés. Les valeurs seront figées pour les prochaines comparaisons.</DialogDescription></DialogHeader>{saveError&&<p className="text-sm text-destructive">{saveError}</p>}<DialogFooter><Button variant="outline" disabled={saving} onClick={()=>setSnapshotOpen(false)}>Annuler</Button><Button disabled={saving} onClick={()=>void send({kind:"snapshot"})}>{saving?"Enregistrement…":"Clôturer"}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!detail} onOpenChange={v=>{if(!v)setHistoryId(null);}}><DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Revue du {date(detail?.created_at)}</DialogTitle><DialogDescription>Photographie des engagements et des estimations à la clôture.</DialogDescription></DialogHeader><div className="divide-y divide-border">{detail?.rows.filter(included).map(r=><div key={r.id} className="flex justify-between gap-4 py-3 text-sm"><div><p className="font-medium">{r.company}</p><p className="text-xs text-muted-foreground">{r.nextStep||"Sans action"} · {date(r.dueAt)}</p></div><span className="whitespace-nowrap font-medium">{euro(r.annual)}</span></div>)}</div></DialogContent></Dialog>
  </div>;
}
