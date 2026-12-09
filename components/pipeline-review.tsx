"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarClock, RefreshCw, Search, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { actionStatus, weighted, type PipelineReviewRow } from "@/lib/pipeline-review";

const euro = (value: number | null) => value === null ? "—" : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(value);
const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value)) : "—";
const statusLabels = { missing: "Action manquante", undated: "Sans échéance", late: "En retard", week: "Cette semaine", planned: "Planifiée" };
const selectClass = "h-10 rounded-md border border-input bg-background px-3 text-sm";
const sum = (values: (number | null)[]) => values.reduce<number>((total, n) => total + (n ?? 0), 0);
const metric = (values: (number | null)[]) => values.some(n => n !== null) ? euro(sum(values)) : "—";

export function PipelineReview() {
  const [rows, setRows] = useState<PipelineReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [limited, setLimited] = useState(false);
  const [updated, setUpdated] = useState("");
  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("");
  const [pipeline, setPipeline] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("priority");
  const [edit, setEdit] = useState<PipelineReviewRow | null>(null);
  const [step, setStep] = useState("");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/deals/pipeline-review", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || "Chargement impossible");
      setRows(data.rows); setUpdated(data.generatedAt); setLimited(data.limited); setNow(Date.now());
    } catch (e) { setError(e instanceof Error ? e.message : "Chargement impossible"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const owners = [...new Set(rows.map(r => r.owner).filter((v): v is string => !!v))].sort();
  const pipelines = [...new Set(rows.map(r => r.pipeline))].sort();
  const scoped = useMemo(() => rows.filter(r =>
    (!owner || r.owner === owner) && (!pipeline || r.pipeline === pipeline) &&
    (!query.trim() || [r.title, r.company, r.stage, r.nextStep, r.owner].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
  ), [rows, owner, pipeline, query]);
  const needsAction = (r: PipelineReviewRow) => ["missing", "undated", "late"].includes(actionStatus(r, now));
  const visible = scoped.filter(r => filter === "all" || (filter === "urgent" && needsAction(r)) || (filter === "unpriced" && r.annual === null) || (filter === "week" && actionStatus(r, now) === "week"))
    .sort((a,b) => sort === "revenue" ? (b.annual ?? -1) - (a.annual ?? -1) : sort === "close" ? (Date.parse(a.closeDate || "") || Infinity) - (Date.parse(b.closeDate || "") || Infinity) : Number(needsAction(b)) - Number(needsAction(a)) || (weighted(b.annual,b.probability) ?? -1) - (weighted(a.annual,a.probability) ?? -1));
  const stages = [...new Set(scoped.map(r => r.stage))].map(stage => {
    const items = scoped.filter(r => r.stage === stage);
    return { stage, count: items.length, annual: sum(items.map(r => r.annual)), priced: items.some(r => r.annual !== null) };
  }).sort((a,b) => b.annual - a.annual);
  const maxStage = Math.max(1,...stages.map(s => s.annual));
  const urgent = scoped.filter(needsAction).length;
  const priced = scoped.filter(r => r.annual !== null).length;
  const weightedCount = scoped.filter(r => weighted(r.annual,r.probability) !== null).length;

  function openEdit(row: PipelineReviewRow) {
    setEdit(row); setStep(row.nextStep || ""); setDue(""); setSaveError(""); setNotice("");
  }
  async function save() {
    if (!edit || !step.trim() || !due || saving) return;
    setSaving(true); setSaveError("");
    try {
      const response = await fetch("/api/deals/pipeline-review", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({id:edit.id,nextStep:step.trim(),dueAt:new Date(due).toISOString()}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || "Enregistrement impossible");
      setEdit(null); setNotice("Prochaine action enregistrée et tâche HubSpot créée."); await load();
    } catch(e) { setSaveError(e instanceof Error ? e.message : "Enregistrement impossible"); }
    finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-[1680px] px-4 py-6 lg:px-7">
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-[11px] font-bold uppercase tracking-widest text-primary">Gando · Closing</p><h1 className="mt-1 text-3xl font-black tracking-tight">Pipeline review</h1><p className="mt-1 text-sm text-muted-foreground">Combien peut rapporter le pipeline et que faut-il faire pour signer ?</p></div>
      <Button variant="outline" disabled={loading} onClick={() => void load()}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}/> Actualiser</Button>
    </div>
    {error && <div role="alert" className="mb-4 rounded-lg border border-rose-500/30 p-3 text-sm text-rose-600">{error}{updated ? " · Dernières données conservées." : ""}</div>}
    {limited && <p className="mb-4 text-sm text-amber-600">Limite de lecture atteinte : le pipeline affiché peut être incomplet.</p>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-600">{notice}</p>}
    {loading && !updated ? <p className="py-12 text-center text-sm text-muted-foreground">Chargement du pipeline…</p> : error && !updated ? null : <>
    <div className="mb-4 flex flex-wrap gap-2">
      <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><Input className="pl-9" placeholder="Rechercher un deal…" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <select aria-label="Commercial" className={selectClass} value={owner} onChange={e=>setOwner(e.target.value)}><option value="">Tous les commerciaux</option>{owners.map(v=><option key={v}>{v}</option>)}</select>
      <select aria-label="Pipeline" className={selectClass} value={pipeline} onChange={e=>setPipeline(e.target.value)}><option value="">Tous les pipelines</option>{pipelines.map(v=><option key={v}>{v}</option>)}</select>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        {label:"CA annuel potentiel",value:metric(scoped.map(r=>r.annual)),sub:`${priced}/${scoped.length} deals chiffrés · régime établi`},
        {label:"CA mensuel potentiel",value:metric(scoped.map(r=>r.annual === null ? null : r.annual / 12)),sub:"CA annuel / 12, pas du CA acquis"},
        {label:"Forecast annuel pondéré",value:metric(scoped.map(r=>weighted(r.annual,r.probability))),sub:`${weightedCount} deals · potentiel × probabilité`},
        {label:"Actions à sécuriser",value:String(urgent),sub:"En retard, sans action ou sans échéance"},
      ].map(k=><div key={k.label} className="rounded-xl border border-border bg-card p-4"><p className="text-xs font-medium text-muted-foreground">{k.label}</p><p className="mt-2 text-2xl font-black tabular-nums">{k.value}</p><p className="mt-1 text-xs text-muted-foreground">{k.sub}</p></div>)}
    </div>
    <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_2fr]">
      <div className="rounded-xl border border-border bg-card p-4"><h2 className="text-sm font-bold">Valeur CRM & rentabilité</h2><dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between gap-2"><dt className="text-muted-foreground">Montants des deals CRM</dt><dd className="font-semibold">{metric(scoped.map(r=>r.amount))}</dd></div><div className="flex justify-between gap-2"><dt className="text-muted-foreground">Contribution annuelle SD04</dt><dd className="font-semibold">{metric(scoped.map(r=>r.contribution))}</dd></div><div className="flex justify-between gap-2"><dt className="text-muted-foreground">Deals à chiffrer</dt><dd className="font-semibold">{scoped.length-priced}</dd></div></dl><p className="mt-3 text-xs leading-5 text-muted-foreground">Montants CRM séparés du CA annuel. Contribution indicative, après assurance et paiement du modèle SD04, hors autres coûts.</p></div>
      <div className="rounded-xl border border-border bg-card p-4"><h2 className="mb-3 text-sm font-bold">Potentiel par étape</h2><div className="max-h-48 space-y-3 overflow-y-auto">{stages.length ? stages.map(s=><div key={s.stage}><div className="mb-1 flex justify-between gap-2 text-xs"><span>{s.stage} · {s.count}</span><strong>{s.priced ? euro(s.annual) : "À chiffrer"}</strong></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:Math.max(0,s.annual/maxStage*100)+"%"}}/></div></div>) : <p className="text-sm text-muted-foreground">Aucun deal.</p>}</div></div>
    </div>
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Revue des opportunités <span className="text-sm font-normal text-muted-foreground">({visible.length})</span></h2><div className="flex flex-wrap gap-2"><select aria-label="Filtre actions" value={filter} onChange={e=>setFilter(e.target.value)} className={selectClass}><option value="all">Tous les deals</option><option value="urgent">Actions à sécuriser</option><option value="week">À faire cette semaine</option><option value="unpriced">À chiffrer</option></select><select aria-label="Tri" value={sort} onChange={e=>setSort(e.target.value)} className={selectClass}><option value="priority">Priorité d’action</option><option value="revenue">CA annuel décroissant</option><option value="close">Date de closing</option></select></div></div>
    <div className="mt-3 overflow-x-auto rounded-xl border border-border bg-card"><table className="w-full min-w-[1150px] text-left text-sm"><thead className="border-b border-border bg-muted/30 text-xs text-muted-foreground"><tr>{["Deal / commercial","Étape / probabilité","CA mensuel","CA annuel / pondéré","Closing","Next step / échéance","Blocages",""].map((h,i)=><th key={i} className="px-3 py-3 font-semibold">{h}</th>)}</tr></thead><tbody>
      {visible.map(r=>{const status=actionStatus(r,now);return <tr key={r.id} className="border-b border-border last:border-0 align-top hover:bg-muted/20"><td className="max-w-56 px-3 py-4"><div className="font-bold">{r.company}</div><div className="text-xs text-muted-foreground">{r.title} · {r.owner || "Non assigné"}</div></td><td className="px-3 py-4"><div className="font-medium">{r.stage}</div><div className="text-xs text-muted-foreground">{r.probability === null ? "Probabilité inconnue" : Math.round(r.probability*100)+" %"}</div></td><td className="whitespace-nowrap px-3 py-4 font-semibold">{euro(r.annual===null?null:r.annual/12)}</td><td className="whitespace-nowrap px-3 py-4"><div className="font-bold">{r.annual===null?"À chiffrer":euro(r.annual)}</div><div className="text-xs text-muted-foreground">{euro(weighted(r.annual,r.probability))} pondéré</div><div className="text-[10px] text-muted-foreground">{r.source}</div></td><td className="whitespace-nowrap px-3 py-4">{date(r.closeDate)}</td><td className="min-w-52 max-w-72 px-3 py-4"><div className="font-medium">{r.nextStep || "Non définie"}</div><div className={`mt-1 flex items-center gap-1 text-xs ${["missing","undated","late"].includes(status)?"text-amber-600":"text-muted-foreground"}`}><CalendarClock className="h-3.5 w-3.5"/>{statusLabels[status]} · {date(r.dueAt)}</div>{r.crm && <button className="mt-2 flex items-center gap-1 text-xs font-semibold text-primary hover:underline" onClick={()=>openEdit(r)}><PencilLine className="h-3 w-3"/>Planifier une action</button>}</td><td className="max-w-52 px-3 py-4 text-xs text-muted-foreground">{r.blockers.join(" · ") || "—"}</td><td className="whitespace-nowrap px-3 py-4">{r.roomHref ? <Link href={r.roomHref} className="flex items-center gap-1 text-xs font-semibold text-primary">Deal Room <ArrowUpRight className="h-3.5 w-3.5"/></Link> : r.href ? <a href={r.href} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-primary">HubSpot <ArrowUpRight className="h-3.5 w-3.5"/></a> : null}</td></tr>})}
      {!visible.length && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Aucune opportunité pour ces filtres.</td></tr>}
    </tbody></table></div>
    <p className="mt-4 text-xs leading-5 text-muted-foreground">Sources : deals HubSpot ouverts et Deal Rooms autonomes non signées. CA annuel = potentiel annuel CRM si renseigné, sinon simulation SD04 personnalisée. Les exemples par défaut et données manquantes ne sont pas comptés. Probabilités HubSpot ou hypothèses SD01–SD05 (15 / 30 / 50 / 75 / 90 %). Les actions autonomes sont des suggestions à confirmer ; les dates de closing ne sont pas des échéances de tâche. Actualisé : {date(updated)}.</p>
    </>}
    {edit && <div className="fixed inset-0 z-[60] grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Planifier une action"><form className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl" onSubmit={e=>{e.preventDefault();void save();}}><h2 className="text-lg font-bold">Next step · {edit.company}</h2><label className="block text-sm">Action<Input className="mt-1" value={step} onChange={e=>setStep(e.target.value)} required placeholder="Ex. Valider la proposition avec la direction"/></label><label className="block text-sm">Échéance<Input className="mt-1" type="datetime-local" value={due} onChange={e=>setDue(e.target.value)} required/></label><p className="text-xs text-muted-foreground">Met à jour la prochaine étape et crée une nouvelle tâche HubSpot pour le propriétaire du deal.</p>{saveError && <p role="alert" className="text-sm text-rose-600">{saveError}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={()=>setEdit(null)}>Annuler</Button><Button type="submit" disabled={saving || !step.trim() || !due}>{saving?"Enregistrement…":"Enregistrer"}</Button></div></form></div>}
  </div>;
}
