import { NextRequest } from "next/server";
import { apiError } from "@/lib/hubspot";
import { getPipelineReviewDeals, processDealRoomAction } from "@/lib/hubspot/deals";
import { requireSDInternalAccess } from "@/lib/sd-room-access";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createEmptySD04 } from "@/lib/sd-stage-content";
import { computeQuickDealEconomics, type GandoEconomics } from "@/lib/quick-deal-economics";
import type { PipelineReviewRow } from "@/lib/pipeline-review";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const probabilities: Record<string, number> = { SD01: .15, SD02: .3, SD03: .5, SD04: .75, SD05: .9 };
const nextSteps: Record<string, string> = { SD01: "Qualifier le besoin", SD02: "Valider les données du client", SD03: "Valider la solution", SD04: "Obtenir la validation de la proposition", SD05: "Obtenir la signature du contrat" };

function estimate(content: unknown, version: number) {
  if (!content || typeof content !== "object" || version <= 1) return null;
  const raw = (content as Record<string, unknown>).gandoEconomics;
  if (!raw || typeof raw !== "object") return null;
  const values = raw as Record<string, unknown>;
  const defaults = createEmptySD04().gandoEconomics;
  const keys = Object.keys(defaults) as (keyof GandoEconomics)[];
  if (!keys.every(key => typeof values[key] === "number" && Number.isFinite(values[key]) && Number(values[key]) >= 0)) return null;
  // Do not count the untouched example supplied by the editor.
  if (keys.every(key => values[key] === defaults[key])) return null;
  const economics = values as GandoEconomics;
  if (economics.averageDeposit <= 0 || economics.monthlyActivations <= 0 || economics.gandoRatePercent <= 0) return null;
  return { ...computeQuickDealEconomics(economics), monthlyActivations: economics.monthlyActivations };
}

export async function GET() {
  try {
    await requireSDInternalAccess();
    const admin = getSupabaseAdmin();
    const [crm, roomsResult, docsResult] = await Promise.all([
      getPipelineReviewDeals(),
      admin.from("deal_rooms").select("id,hubspot_deal_id,title,company_name,room_mode,status,current_stage,contract_signed_at,updated_at").neq("status", "archived").order("updated_at", { ascending: false }).limit(1000),
      admin.from("sd_documents").select("room_id,code,status,version,content,published_content").in("code", ["SD04", "SD05"]).limit(2000),
    ]);
    if (roomsResult.error) throw roomsResult.error;
    if (docsResult.error) throw docsResult.error;
    const rooms = roomsResult.data || [];
    const docs = docsResult.data || [];
    const roomByCrm = new Map<string, typeof rooms[number]>();
    for (const room of rooms) if (!roomByCrm.has(room.hubspot_deal_id)) roomByCrm.set(room.hubspot_deal_id, room);
    const model = (roomId: string) => {
      const doc = docs.find(d => d.room_id === roomId && d.code === "SD04");
      return doc ? estimate(doc.content, Number(doc.version)) : null;
    };
    const rows: PipelineReviewRow[] = crm.results.map(deal => {
      const room = roomByCrm.get(deal.id);
      const economics = room ? model(room.id) : null;
      return {
        ...deal, crm: true, annual: deal.annual ?? economics?.annualGandoRevenue ?? null,
        contribution: economics?.annualContribution ?? null,
        source: deal.annual !== null ? "Potentiel annuel CRM" : economics ? "Simulation SD04" : null,
        roomHref: room ? `/deal-room/${encodeURIComponent(room.hubspot_deal_id)}/sd` : null,
      };
    });
    for (const room of rooms) {
      if (!room.hubspot_deal_id.startsWith("standalone:") || room.contract_signed_at || docs.some(d => d.room_id === room.id && d.code === "SD05" && d.status === "validated")) continue;
      const economics = model(room.id);
      const stage = docs.some(d => d.room_id === room.id && d.code === "SD05" && d.status === "published") ? "SD05"
        : docs.some(d => d.room_id === room.id && d.code === "SD04" && ["published","validated"].includes(d.status)) ? "SD04" : room.current_stage;
      const suggestion = nextSteps[stage] || "Définir la prochaine action";
      rows.push({
        id: room.hubspot_deal_id, title: room.title, company: room.company_name, owner: null, stage,
        pipeline: "Deal Room autonome", probability: probabilities[stage] ?? null, amount: null,
        annual: economics?.annualGandoRevenue ?? null, contribution: economics?.annualContribution ?? null,
        volume: null, source: economics ? "Simulation SD04" : null, closeDate: null, nextStep: null, dueAt: null,
        blockers: [`Action suggérée : ${suggestion}`], href: null,
        roomHref: `/deal-room/${encodeURIComponent(room.hubspot_deal_id)}/sd`, crm: false,
      });
    }
    return Response.json({ rows, limited: crm.limited || rooms.length >= 1000 || docs.length >= 2000, generatedAt: new Date().toISOString() });
  } catch (error) { return apiError(error); }
}

export async function POST(request: NextRequest) {
  try {
    await requireSDInternalAccess();
    const body = await request.json();
    if (typeof body.id !== "string" || !/^\d+$/.test(body.id) || typeof body.nextStep !== "string" || !body.nextStep.trim() || typeof body.dueAt !== "string" || !Number.isFinite(Date.parse(body.dueAt))) {
      return Response.json({ error: "Deal, prochaine action et échéance obligatoires." }, { status: 400 });
    }
    const result = await processDealRoomAction(body.id, { action: "next_step", nextStep: body.nextStep.trim(), dueAt: body.dueAt });
    return Response.json(result);
  } catch (error) { return apiError(error); }
}
