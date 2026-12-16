import { hubspotJson } from "@/lib/hubspot";

type AssociationLabel = { category?: string; typeId?: number | string; label?: string | null };

// HubSpot renders the note body as HTML: escape it and keep the line breaks.
function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\n/g, "<br>");
}

// Creates a note on the company timeline. Returns the created HubSpot note.
export async function createCompanyNote(companyId: string, noteBody: string): Promise<{ id: string | number; [key: string]: unknown }> {
  const labelsPayload = await hubspotJson("/crm/associations/2026-03/notes/companies/labels");
  const labels: AssociationLabel[] = labelsPayload?.results || [];
  const association = labels.find(item => item.category === "HUBSPOT_DEFINED" && item.label == null)
    || labels.find(item => item.category === "HUBSPOT_DEFINED");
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
