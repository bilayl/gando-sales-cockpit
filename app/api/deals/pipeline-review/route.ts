import { NextRequest } from "next/server";
import { apiError, hubspotJson } from "@/lib/hubspot";
import { createTask } from "@/lib/hubspot/tasks";
import { ASSOCIATION_TYPES, getPipelineReviewDeals, processDealRoomAction } from "@/lib/hubspot/deals";
import { requireSDInternalAccess } from "@/lib/sd-room-access";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { readGandoKpiSourceRecords } from "@/lib/gando-kpi-source";
import { createEmptySD04 } from "@/lib/sd-stage-content";
import { computeQuickDealEconomics, type GandoEconomics } from "@/lib/quick-deal-economics";
import { emptyMeta, emptyEconomic, reviewEconomics, included, type PipelineReviewRow, type ReviewMeta, type ReviewEconomicInput } from "@/lib/pipeline-review";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const probabilities:Record<string,number>={SD01:.15,SD02:.3,SD03:.5,SD04:.75,SD05:.9};
const suggestions:Record<string,string>={SD01:"Qualifier le besoin",SD02:"Valider les données du client",SD03:"Valider la solution",SD04:"Obtenir la validation de la proposition",SD05:"Obtenir la signature du contrat"};

function estimate(content:unknown,version:number){
  if(!content||typeof content!=="object"||version<=1)return null;
  const raw=(content as Record<string,unknown>).gandoEconomics;
  if(!raw||typeof raw!=="object")return null;
  const values=raw as Record<string,unknown>, defaults=createEmptySD04().gandoEconomics;
  const keys=Object.keys(defaults) as (keyof GandoEconomics)[];
  if(!keys.every(k=>typeof values[k]==="number"&&Number.isFinite(values[k])&&Number(values[k])>=0)||keys.every(k=>values[k]===defaults[k]))return null;
  const economics=values as GandoEconomics;
  if(economics.averageDeposit<=0||economics.monthlyActivations<=0||economics.gandoRatePercent<=0)return null;
  const result=computeQuickDealEconomics(economics);
  const sourceModel:ReviewEconomicInput={
    eligibleMonthly:economics.monthlyActivations,adoptionPercent:100,averageDeposit:economics.averageDeposit,ratePercent:economics.gandoRatePercent,
    partnerPercent:economics.partnerMarginPercent,subscription:economics.monthlySubscription,collectionRevenue:result.collectionRevenue,
    insurancePercent:economics.insuranceCostPercent,paymentPercent:economics.paymentCostPercent,paymentFixed:economics.paymentFixedCost,royalty:null,lossPercent:null
  };
  return {...result,monthlyActivations:economics.monthlyActivations,sourceModel};
}
function fail(message:string,status=400):never {throw Object.assign(new Error(message),{status});}
async function pages(table:string,columns:string,filter:(q:any)=>any=(q)=>q){
  const admin=getSupabaseAdmin(), rows:any[]=[];
  for(let offset=0;offset<10000;offset+=500){
    const {data,error}=await filter(admin.from(table).select(columns)).range(offset,offset+499);
    if(error)throw new Error("Lecture "+table+" impossible : "+error.message);
    rows.push(...(data||[]));
    if((data||[]).length<500)return {rows,limited:false};
  }
  return {rows,limited:true};
}
async function loadRows(){
  const [crm,roomsRes,docsRes,metaRes,accountRecords,depositRecords]=await Promise.all([
    getPipelineReviewDeals(),
    pages("deal_rooms","id,hubspot_deal_id,company_hubspot_id,title,company_name,room_mode,status,current_stage,contract_signed_at,created_by_email,crm_link,updated_at",q=>q.neq("status","archived").order("updated_at",{ascending:false}).order("id")),
    pages("sd_documents","room_id,code,status,version,content,published_version,published_content",q=>q.in("code",["SD04","SD05"]).order("id")),
    pages("pipeline_review_meta","deal_id,data",q=>q.order("deal_id")),
    readGandoKpiSourceRecords("accounts"),readGandoKpiSourceRecords("deposits"),
  ]);
  const rooms=roomsRes.rows, docs=docsRes.rows;
  const activationDates=new Map<string,number[]>();
  for(const deposit of depositRecords){const p=deposit.payload, id=typeof p.account_id==="string"?p.account_id:"", t=typeof p.start_at==="string"?Date.parse(p.start_at):NaN;
    if(!id||p.is_archived===true||p.is_archived==="true"||!Number.isFinite(t)||t>Date.now())continue;
    const dates=activationDates.get(id)??[];dates.push(t);activationDates.set(id,dates);
  }
  const accounts=accountRecords.map(r=>({id:r.source_id,name:String(r.payload.display_name||r.payload.company_name||"Compte "+r.source_id.slice(-6)),company:String(r.payload.company_name||""),count:activationDates.get(r.source_id)?.length??0})).sort((a,b)=>a.name.localeCompare(b.name));
  
  const metas=new Map<string,ReviewMeta>(metaRes.rows.map(x=>[x.deal_id,{...emptyMeta,...x.data}]));
  const roomByCrm=new Map<string,any>();
  for(const room of rooms)if(!roomByCrm.has(room.hubspot_deal_id))roomByCrm.set(room.hubspot_deal_id,room);
  const crmIds=new Set(crm.results.map(r=>r.id));
  const model=(roomId:string)=>{const d=docs.find(d=>d.room_id===roomId&&d.code==="SD04");return d?estimate(d.published_content??d.content,Number(d.published_content?d.published_version:d.version)):null;};
  const signed=(room:any)=>Boolean(room?.contract_signed_at||docs.some(d=>d.room_id===room?.id&&d.code==="SD05"&&d.status==="validated"));
  const rows:PipelineReviewRow[]=crm.results.map(deal=>{
    const room=roomByCrm.get(deal.id), economics=room?model(room.id):null;
    const lifecycle=deal.lifecycle==="lost"?"lost":signed(room)?"signed":deal.lifecycle;
    return {...deal,lifecycle,probability:lifecycle==="signed"?1:deal.probability,signedAt:room?.contract_signed_at??deal.signedAt,
      crm:true,annual:deal.annual??economics?.annualGandoRevenue??null,
      contribution:economics?.annualContribution??null,volume:economics?.monthlyActivations??deal.volume,sourceModel:economics?.sourceModel??null,
      source:deal.annual!==null?"Potentiel annuel CRM":economics?"Simulation SD04":null,
      roomHref:room?"/deal-room/"+encodeURIComponent(room.hubspot_deal_id)+"/sd":"/deal-room/"+encodeURIComponent(deal.id)};
  });
  for(const room of rooms){
    if(crmIds.has(room.hubspot_deal_id)||!room.hubspot_deal_id.startsWith("standalone:"))continue;
    const economics=model(room.id), isSigned=signed(room);
    const stage=isSigned?"Contrat signé":docs.some(d=>d.room_id===room.id&&d.code==="SD05"&&d.status==="published")?"SD05":
      docs.some(d=>d.room_id===room.id&&d.code==="SD04"&&["published","validated"].includes(d.status))?"SD04":room.current_stage;
    rows.push({id:room.hubspot_deal_id,title:room.title,company:room.company_name,owner:room.created_by_email||null,stage,
      pipeline:"Deal Room autonome",probability:isSigned?1:probabilities[stage]??null,amount:null,annual:economics?.annualGandoRevenue??null,
      contribution:economics?.annualContribution??null,sourceModel:economics?.sourceModel??null,source:economics?"Simulation SD04":null,volume:economics?.monthlyActivations??null,
      closeDate:room.contract_signed_at??null,signedAt:room.contract_signed_at??null,lifecycle:isSigned?"signed":"open",
      companyId:room.company_hubspot_id??null,nextStep:null,dueAt:null,blockers:[],suggestion:suggestions[stage]??null,href:null,
      roomHref:"/deal-room/"+encodeURIComponent(room.hubspot_deal_id)+"/sd",crm:false});
  }
  const byId=new Map(rows.map(r=>[r.id,r]));
  for(const row of rows){
    const meta=metas.get(row.id)??{...emptyMeta};
    row.meta=meta;
    if(meta.accountId&&row.lifecycle==="signed"){
      const dates=activationDates.get(meta.accountId)??[];
      // For existing renters, count activations from the recorded deal signature/close reference.
      const start=row.signedAt?Date.parse(row.signedAt.slice(0,10)):0;
      const relevant=dates.filter(t=>!Number.isFinite(start)||t>=start);
      row.actualActivation=relevant.length?new Date(Math.min(...relevant)).toISOString():null;
      row.activationSource=row.actualActivation?"Gando":null;row.activationCount=relevant.length;
    }else if(meta.firstActivation&&row.lifecycle==="signed"&&!meta.accountId){row.actualActivation=meta.firstActivation;row.activationSource="Déclarée";}
    if(meta.closeOverride&&row.lifecycle!=="signed")row.closeDate=meta.closeOverride;
    if(meta.ownerOverride)row.owner=meta.ownerOverride;
    if(meta.model){const value=reviewEconomics(meta.model);row.annual=value?.annual??null;row.contribution=value?.contribution??null;row.volume=value?.volume??null;row.source="Modèle Cockpit";}
    else if(meta.annualOverride!==null){row.annual=meta.annualOverride;row.source="Estimation Cockpit";row.contribution=null;}
    if(meta.action&&!meta.actionDone){row.nextStep=meta.action;row.dueAt=meta.actionDue;}
    else if(meta.actionDone&&!row.crmTaskId&&row.nextStep===meta.action){row.nextStep=null;row.dueAt=null;}
    if(meta.blocker)row.blockers=[...row.blockers,meta.blocker];
    if(meta.parentId&&!byId.has(meta.parentId))row.blockers.push("Rattachement non résolu : vérifier le deal parent");
  }
  return {rows,accounts,limited:crm.limited||roomsRes.limited||docsRes.limited||metaRes.limited,generatedAt:new Date().toISOString()};
}
export async function GET(){
  try{
    await requireSDInternalAccess();
    const [data,history]=await Promise.all([loadRows(),getSupabaseAdmin().from("pipeline_review_snapshots").select("id,created_at,created_by,rows").order("created_at",{ascending:false}).limit(12)]);
    if(history.error)throw new Error(history.error.message);
    return Response.json({...data,snapshots:history.data??[]});
  }catch(error){return apiError(error);}
}
const dateValue=(v:unknown)=>{if(v===null||v==="")return null;if(typeof v!=="string"||!Number.isFinite(Date.parse(v)))fail("Date invalide.");return new Date(v).toISOString();};
const short=(v:unknown,max=500)=>{if(v===null||v==="")return null;if(typeof v!=="string"||v.length>max)fail("Texte invalide.");return v.trim()||null;};
function parseEconomic(raw:unknown):ReviewEconomicInput|null{
  if(raw==null)return null;
  if(typeof raw!=="object"||Array.isArray(raw))fail("Modèle économique invalide.");
  const source=raw as Record<string,unknown>, model={...emptyEconomic};
  for(const key of Object.keys(model) as (keyof ReviewEconomicInput)[]){
    const value=source[key];
    if(value===null||value===undefined){model[key]=null;continue;}
    const max=key.endsWith("Percent")?100:1e9;
    if(typeof value!=="number"||!Number.isFinite(value)||value<0||value>max)fail("Hypothèse économique invalide : "+key);
    model[key]=value;
  }
  if(!reviewEconomics(model))fail("Renseignez le volume, l’adoption, la caution, le tarif et les revenus complémentaires (0 si aucun).");
  return model;
}
function parseMeta(raw:any):ReviewMeta{
  if(!raw||typeof raw!=="object")fail("Métadonnées invalides.");
  const annual=raw.annualOverride;
  if(annual!==null&&(typeof annual!=="number"||!Number.isFinite(annual)||annual<0||annual>1e9))fail("CA annuel invalide.");
  if(!Number.isInteger(raw.rampMonths)||raw.rampMonths<1||raw.rampMonths>12)fail("Montée en charge : 1 à 12 mois.");
  if(!["auto","include","exclude"].includes(raw.qualification))fail("Qualification invalide.");
  if(typeof raw.actionDone!=="boolean")fail("Statut d’action invalide.");
  const model=parseEconomic(raw.model);
  if(model&&annual!==null)fail("Choisissez le modèle économique ou un CA annuel manuel, pas les deux.");
  return {annualOverride:annual,model,closeOverride:dateValue(raw.closeOverride),launchDate:dateValue(raw.launchDate),firstActivation:dateValue(raw.firstActivation),accountId:short(raw.accountId,200),rampMonths:raw.rampMonths,
    ownerOverride:short(raw.ownerOverride,150),action:short(raw.action),actionDue:dateValue(raw.actionDue),actionOwner:short(raw.actionOwner,150),
    actionResult:short(raw.actionResult,1000),actionDone:raw.actionDone,blocker:short(raw.blocker,1000),parentId:short(raw.parentId,200),qualification:raw.qualification};
}
export async function POST(request:NextRequest){
  try{
    const actor=await requireSDInternalAccess(), body=await request.json(), admin=getSupabaseAdmin();
    // Legacy callers keep their original, explicit HubSpot task action.
    if(!body.kind){
      if(typeof body.id!=="string"||!/^\d+$/.test(body.id)||typeof body.nextStep!=="string"||!body.nextStep.trim()||typeof body.dueAt!=="string"||!Number.isFinite(Date.parse(body.dueAt)))fail("Deal, prochaine action et échéance obligatoires.");
      return Response.json(await processDealRoomAction(body.id,{action:"next_step",nextStep:body.nextStep.trim(),dueAt:body.dueAt}));
    }
    const current=await loadRows();
    if(current.limited)fail("Lecture incomplète : modification non enregistrée.",409);
    if(body.kind==="snapshot"){
      if(current.limited)fail("Lecture incomplète : revue non enregistrée.",409);
      const rows=current.rows.filter(r=>included(r)||r.lifecycle==="signed");
      const {data,error}=await admin.from("pipeline_review_snapshots").insert({created_by:actor,rows}).select("id,created_at").single();
      if(error)throw new Error(error.message);
      return Response.json({ok:true,snapshot:data});
    }
    if(body.kind!=="meta"||typeof body.id!=="string")fail("Action inconnue.");
    const row=current.rows.find(r=>r.id===body.id);
    if(!row||row.lifecycle==="lost")fail("Opportunité introuvable ou perdue.",404);
    const meta=parseMeta(body.meta);
    if(meta.action&&!meta.actionDone&&(!meta.actionDue||!meta.actionOwner))fail("Une action ouverte nécessite un responsable et une échéance.");
    if(meta.accountId&&!current.accounts.some(a=>a.id===meta.accountId))fail("Compte Gando introuvable.");
    if(meta.accountId&&row.lifecycle!=="signed")fail("Le rapprochement de compte est réservé aux deals signés / gagnés.");
    if(meta.accountId&&current.rows.some(r=>r.id!==row.id&&r.meta?.accountId===meta.accountId&&!r.meta?.parentId)&&!meta.parentId)fail("Ce compte est déjà lié à un autre deal. Rattachez les volumes pour éviter le double comptage.");
    if(meta.firstActivation&&!meta.accountId&&(row.lifecycle!=="signed"||Date.parse(meta.firstActivation)>Date.now()||(row.signedAt&&Date.parse(meta.firstActivation)<Date.parse(row.signedAt.slice(0,10)))))fail("Première caution : date passée et postérieure à la signature.");
    if(meta.launchDate&&row.lifecycle!=="signed"&&(meta.closeOverride||row.closeDate)&&meta.launchDate.slice(0,10)<(meta.closeOverride||row.closeDate)!.slice(0,10))fail("Activation prévue avant le closing.");
    if(meta.parentId){
      const parent=current.rows.find(r=>r.id===meta.parentId);
      if(!parent||parent.id===row.id||parent.lifecycle==="lost"||parent.meta?.parentId||current.rows.some(r=>r.meta?.parentId===row.id))fail("Rattachement invalide : pas de chaîne ou de cycle.");
    }
    if(body.syncTask===true){
      if(!row.crm||!meta.action||(!meta.actionDone&&!meta.actionDue))fail("Synchronisation HubSpot : action et échéance requises.");
      if((body.expectedTaskId??null)!==(row.crmTaskId??null))fail("La tâche HubSpot a changé. Actualisez la page avant de synchroniser.",409);
      if(!row.crmTaskId&&(meta.actionDone||!row.crmOwnerId))fail("Impossible de créer une tâche terminée ou sans propriétaire HubSpot.");
      const properties:Record<string,string>={hs_task_subject:meta.action,hs_task_status:meta.actionDone?"COMPLETED":"NOT_STARTED"};
      if(meta.actionDue)properties.hs_timestamp=meta.actionDue;
      if(row.crmTaskId){await hubspotJson("/crm/objects/2026-03/tasks/"+encodeURIComponent(row.crmTaskId),{method:"PATCH",body:JSON.stringify({properties})});}
      else{await createTask({...properties,hubspot_owner_id:row.crmOwnerId!,hs_task_type:"TODO",hs_task_body:"Action planifiée depuis la Pipeline Review Gando.",hs_task_priority:"HIGH"},[{id:row.id,associationTypeId:ASSOCIATION_TYPES.taskToDeal}]);}
      if(!meta.actionDone){await hubspotJson("/crm/objects/2026-03/deals/"+encodeURIComponent(row.id),{method:"PATCH",body:JSON.stringify({properties:{hs_next_step:meta.action}})});}
    }
    const {error}=await admin.from("pipeline_review_meta").upsert({deal_id:row.id,data:meta,updated_by:actor,updated_at:new Date().toISOString()},{onConflict:"deal_id"});
    if(error)throw new Error(error.message);
    return Response.json({ok:true});
  }catch(error){return apiError(error);}
}
