import { NextRequest, NextResponse } from "next/server";
import { hubspotJson } from "@/lib/hubspot";
import { ensureCompanyQualificationProperties, ensureContactProspectionOptions } from "@/lib/hubspot/qualification-schema";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createCompanyReminderTask } from "@/lib/hubspot/tasks";
import { createGoogleCalendarEvent, isGoogleConfigured } from "@/lib/google";

type WorkflowAction =
  | "NEW"
  | "OPEN"
  | "ATTEMPTED_TO_CONTACT"
  | "CONNECTED"
  | "FOLLOW_UP"
  | "LATER"
  | "DEMO_SCHEDULED"
  | "OPEN_DEAL"
  | "WON"
  | "NOT_INTERESTED"
  | "LOST";

const HUBSPOT_LEAD_STATUS: Partial<Record<WorkflowAction, string>> = {
  NEW: "NEW",
  OPEN: "OPEN",
  ATTEMPTED_TO_CONTACT: "ATTEMPTED_TO_CONTACT",
  CONNECTED: "CONNECTED",
  FOLLOW_UP: "BAD_TIMING",
  LATER: "BAD_TIMING",
  DEMO_SCHEDULED: "CONNECTED",
  OPEN_DEAL: "OPEN_DEAL",
  NOT_INTERESTED: "UNQUALIFIED",
  LOST: "UNQUALIFIED",
};

const PROSPECTION_LABEL: Record<WorkflowAction, string> = {
  NEW: "À contacter",
  OPEN: "À contacter",
  ATTEMPTED_TO_CONTACT: "Tentative",
  CONNECTED: "Contact établi",
  FOLLOW_UP: "À relancer",
  LATER: "Ultérieur",
  DEMO_SCHEDULED: "Démo prévue",
  OPEN_DEAL: "Opportunité",
  WON: "Gagné",
  NOT_INTERESTED: "Pas intéressé",
  LOST: "Perdu",
};

const CONTACT_STATUS: Record<WorkflowAction, string> = {
  NEW: "À prospecter", OPEN: "À prospecter", ATTEMPTED_TO_CONTACT: "En prospection",
  CONNECTED: "Conversation", FOLLOW_UP: "En prospection", LATER: "À recycler",
  DEMO_SCHEDULED: "RDV booké", OPEN_DEAL: "Conversation", WON: "Gagné",
  NOT_INTERESTED: "Pas intéressé", LOST: "Perdu",
};

const QUALIFICATION_SCORE: Record<WorkflowAction, number> = {
  NEW: 20,
  OPEN: 30,
  ATTEMPTED_TO_CONTACT: 45,
  CONNECTED: 70,
  FOLLOW_UP: 80,
  LATER: 60,
  DEMO_SCHEDULED: 85,
  OPEN_DEAL: 90,
  WON: 100,
  NOT_INTERESTED: 10,
  LOST: 5,
};

function parseReminder(value: unknown) {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\n/g, "<br>");
}

async function createCompanyNote(companyId: string, noteBody: string) {
  const labelsPayload = await hubspotJson("/crm/associations/2026-03/notes/companies/labels");
  const labels = labelsPayload?.results || [];
  const association = labels.find((item: any) => item.category === "HUBSPOT_DEFINED" && item.label == null)
    || labels.find((item: any) => item.category === "HUBSPOT_DEFINED");
  if (!association?.typeId) throw new Error("Association HubSpot note/entreprise introuvable");

  return hubspotJson("/crm/objects/2026-03/notes", {
    method: "POST",
    body: JSON.stringify({
      properties: {
        hs_timestamp: new Date().toISOString(),
        hs_note_body: escapeHtml(noteBody),
      },
      associations: [{
        to: { id: companyId },
        types: [{
          associationCategory: association.category,
          associationTypeId: Number(association.typeId),
        }],
      }],
    }),
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Identifiant HubSpot entreprise invalide." }, { status: 400 });

    const body = await request.json();
    const action = String(body.action || "").trim() as WorkflowAction;
    const allowed: WorkflowAction[] = ["NEW", "OPEN", "ATTEMPTED_TO_CONTACT", "CONNECTED", "FOLLOW_UP", "LATER", "DEMO_SCHEDULED", "OPEN_DEAL", "WON", "NOT_INTERESTED", "LOST"];
    if (!allowed.includes(action)) return NextResponse.json({ error: "Action de workflow invalide" }, { status: 400 });

    const reminderAt = parseReminder(body.reminderAt);
    const reason = String(body.reason || "").trim();
    const createTask = body.createTask === true;
    const createCalendarEvent = body.createCalendarEvent === true;
    const createNote = body.createNote === true && Boolean(reason);
    if (action === "LATER") {
      if (!reminderAt) return NextResponse.json({ error: "Une date de reprise est obligatoire pour Ultérieur" }, { status: 400 });
      if (reminderAt.getTime() <= Date.now()) return NextResponse.json({ error: "La date de reprise doit être dans le futur" }, { status: 400 });
    }

    const schema = await ensureCompanyQualificationProperties();
    if (!schema.available.includes("statut_prospection")) {
      return NextResponse.json({ error: "Statut prospection indisponible dans HubSpot.", details: schema.unavailable }, { status: 409 });
    }
    const company = await hubspotJson(`/crm/objects/2026-03/companies/${encodeURIComponent(id)}?properties=name,domain,hubspot_owner_id,hs_lead_status,lifecyclestage,statut_de_lappel,date_de_rappel,statut_prospection&associations=contacts`);
    const associatedIds: string[] = (company.associations?.contacts?.results || []).map((item: any) => String(item.id));
    const requestedContactId = String(body.contactId || "").trim();
    if (requestedContactId && !associatedIds.includes(requestedContactId)) {
      return NextResponse.json({ error: "Ce contact n’est pas associé à cette entreprise." }, { status: 400 });
    }
    const contactId = requestedContactId || (associatedIds.length === 1 && !company.associations?.contacts?.paging?.next ? associatedIds[0] : "");
    if (contactId) await ensureContactProspectionOptions();
    const properties: Record<string, string> = {};
    const leadStatus = HUBSPOT_LEAD_STATUS[action];
    if (leadStatus) properties.hs_lead_status = leadStatus;
    properties.statut_prospection = PROSPECTION_LABEL[action];

    if (action !== "WON" && String(company.properties?.lifecyclestage || "").toLowerCase() === "customer") {
      properties.lifecyclestage = "";
    }

    switch (action) {
      case "NEW":
      case "OPEN":
        properties.statut_de_lappel = "";
        properties.date_de_rappel = "";
        break;
      case "ATTEMPTED_TO_CONTACT":
        properties.statut_de_lappel = "nrp";
        properties.date_de_rappel = "";
        break;
      case "CONNECTED":
      case "DEMO_SCHEDULED":
      case "OPEN_DEAL":
        properties.statut_de_lappel = "interesse";
        properties.date_de_rappel = "";
        break;
      case "FOLLOW_UP":
        properties.statut_de_lappel = "a_rappeler";
        if (reminderAt) properties.date_de_rappel = reminderAt.toISOString();
        break;
      case "LATER":
        properties.statut_de_lappel = "a_une_date_ulterieure";
        properties.date_de_rappel = reminderAt!.toISOString();
        break;
      case "NOT_INTERESTED":
        properties.statut_de_lappel = "pas_interesse";
        properties.date_de_rappel = "";
        break;
      case "WON":
        properties.lifecyclestage = "customer";
        properties.statut_de_lappel = "interesse";
        properties.date_de_rappel = "";
        break;
      case "LOST":
        properties.date_de_rappel = "";
        break;
    }

    const updated = await hubspotJson(`/crm/objects/2026-03/companies/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ properties }),
    });

    const supabase = getSupabaseAdmin();
    const { data: existing } = await supabase.from("companies").select("*").eq("hubspot_id", id).maybeSingle();
    if (existing) {
      const merged = { ...(existing.raw_data?.properties ?? {}), ...(updated.properties ?? properties) };
      const { error } = await supabase.from("companies").update({
        raw_data: { ...existing.raw_data, ...updated, properties: merged, updatedAt: new Date().toISOString() },
        hubspot_updated_at: new Date().toISOString(),
        prospecting_status: PROSPECTION_LABEL[action],
        qualification_status: PROSPECTION_LABEL[action],
        qualification_score: QUALIFICATION_SCORE[action],
        qualification_reason: reason || "Statut modifié depuis le Gando Sales Cockpit",
        qualification_next_action_at: reminderAt?.toISOString() || null,
        qualification_last_call_status: properties.statut_de_lappel || existing.qualification_last_call_status || null,
        qualification_source: "sales_cockpit_manual",
      }).eq("hubspot_id", id);
      if (error) throw new Error(`Statut enregistré dans HubSpot, mais synchronisation locale échouée : ${error.message}`);
    }

    let updatedContact: any = null;
    if (contactId) {
      try {
        const currentContact = await hubspotJson(`/crm/objects/2026-03/contacts/${encodeURIComponent(contactId)}?properties=statut_prospection,date_prochaine_relance,date_recyclage`);
        const contactStatus = action === "OPEN_DEAL" && currentContact.properties?.statut_prospection === "RDV booké"
          ? "RDV booké" : CONTACT_STATUS[action];
        const contactProperties = {
          statut_prospection: contactStatus,
          date_prochaine_relance: action === "FOLLOW_UP" && reminderAt ? reminderAt.toISOString() : "",
          date_recyclage: action === "LATER" && reminderAt ? reminderAt.toISOString() : "",
        };
        updatedContact = await hubspotJson(`/crm/objects/2026-03/contacts/${encodeURIComponent(contactId)}`, {
          method: "PATCH",
          body: JSON.stringify({ properties: contactProperties }),
        });
        const { data: localContact, error: contactReadError } = await supabase.from("contacts").select("*").eq("hubspot_id", contactId).maybeSingle();
        if (contactReadError) throw contactReadError;
        if (localContact) {
          const { error } = await supabase.from("contacts").update({
            raw_data: { ...localContact.raw_data, ...updatedContact, properties: { ...localContact.raw_data?.properties, ...contactProperties, ...updatedContact.properties } },
            hubspot_updated_at: updatedContact.updatedAt || new Date().toISOString(),
          }).eq("hubspot_id", contactId);
          if (error) throw error;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String((error as any)?.message || error);
        return NextResponse.json({ error: `Entreprise enregistrée dans HubSpot, mais synchronisation du contact incomplète : ${message}` }, { status: 502 });
      }
    }

    let task: any = null;
    let note: any = null;
    let calendar: { created: boolean; event?: any; error?: string; calendarId?: string } = { created: false };

    if (reminderAt && createTask && (action === "LATER" || action === "FOLLOW_UP")) {
      task = await createCompanyReminderTask(
        {
          ...company,
          id,
          properties: {
            ...(company.properties || {}),
            ...properties,
          },
        },
        reminderAt,
        reason,
      );
    }

    if (reminderAt && createCalendarEvent && (action === "LATER" || action === "FOLLOW_UP")) {
      if (!isGoogleConfigured()) {
        calendar = { created: false, error: "Google Calendar n’est pas configuré." };
      } else {
        try {
          const calendarId = process.env.GOOGLE_SHARED_CALENDAR_ID
            || process.env.GOOGLE_CALENDAR_ID
            || "sales@gando.app";
          const companyName = company.properties?.name || company.properties?.domain || "Entreprise";
          const event = await createGoogleCalendarEvent({
            calendarId,
            summary: `Rappeler — ${companyName}`,
            description: [
              "Relance créée depuis Gando Sales Cockpit.",
              reason ? `Contexte : ${reason}` : "",
              `Entreprise HubSpot : ${id}`,
            ].filter(Boolean).join("\n"),
            start: reminderAt.toISOString(),
            end: new Date(reminderAt.getTime() + 30 * 60_000).toISOString(),
          });
          calendar = { created: true, event, calendarId };
        } catch (error) {
          calendar = {
            created: false,
            error: error instanceof Error ? error.message : "Impossible de créer l’événement calendrier.",
          };
        }
      }
    }

    if (createNote && reason) {
      note = await createCompanyNote(id, reason);
    }

    const companyResponse = {
      ...updated,
      properties: {
        ...properties,
        ...(updated.properties || {}),
        qualification_status: PROSPECTION_LABEL[action],
        qualification_score: String(QUALIFICATION_SCORE[action]),
        qualification_reason: reason || "Statut modifié depuis le Gando Sales Cockpit",
        qualification_next_action_at: reminderAt?.toISOString() || "",
      },
    };

    return NextResponse.json({
      company: companyResponse,
      contact: updatedContact,
      task,
      note,
      calendar,
      workflow: {
        action,
        reminderAt: reminderAt?.toISOString() || null,
        contactId: contactId || null,
        automationOwner: "company",
      },
    });
  } catch (error) {
    const e = error as Error & { status?: number };
    return NextResponse.json({ error: e.message || "Erreur workflow HubSpot", details: e }, { status: e.status || 500 });
  }
}
