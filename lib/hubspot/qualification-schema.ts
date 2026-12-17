import { hubspotJson } from "@/lib/hubspot";

type PropertySchema = {
  name: string;
  label: string;
  type: "enumeration";
  fieldType: "checkbox" | "select";
  options: Array<{ value: string; label: string }>;
};

const qualificationOptions = {
  appreciation: [
    "Moins de cout loueur (client paie)",
    "Garantie",
    "Montant max de caution sécurisée",
    "Pas de blocage de fond pour le client final",
    "Paiement résa + caution Gando",
    "Cashback",
    "Durée de caution 60 jours",
    "Blocage de caution à distance",
    "Gain de temps pour ne pas devoir faire un plbs",
  ],
  objections: [
    "Frais de sécu trop important pour le client",
    "Le parcours formulaire client est trop long avec risque de churn",
    "Envoi de caution avant le début du contrat",
    "Besoin d'intégration outil de gestion",
    "Montant max de caution insuffisant",
    "Frais d'encaissement trop important",
    "Garantie pas assez immédiate et couverte que TPE",
    "Besoin de paiement résa/ d'accompte",
    "Besoin que le client puisse payer au delà de la caution (rachat de franchise)",
    "Durée de caution trop faible",
    "Activation de la caution complexe",
    "Besoin de savoir combien ca coute au client avant",
    "Le concept \"Produit\" n'est pas adapté pour les locations successives",
    "Besoin de notification quand la caution change de statut",
    "Envoyer le lien de la caution par SMS",
    "Avoir plusieurs membres dans un même compte Gando",
    "Client assez agés pas à l'aise avec en ligne",
    "Simuler le montant des frais d'encaissement",
    "La gestion de l'encaissement est trop chronophage pour lui",
    "Besoin de changer le contrat de location de durée",
    "Besoin de gestion multicomptes",
    "Besoin d'encaisser plusieurs fois",
    "Pas adapté aux petits montants de réservation",
    "N'a pas l'habitude",
    "Ne pas bloquer les fonds n'est pas rassurant",
  ],
  campaigns: [
    ["1st gros compte", "1st gros compte"],
    ["Pré-intégration Cityrent", "City rent"],
    ["Pré-intégration Teori", "Teori"],
    ["Fleetee", "Fleetee"],
    ["myrentacar/hitech", "myrentacar/hitech"],
    ["Bookcar", "Bookcar"],
    ["Aucun outil de gestio", "Aucun outil de gestion"],
    ["Autre", "Autre"],
    ["Rodeeo", "Rodeeo"],
  ] as Array<[string, string]>,
  suite: ["INSCRIT", "Mail envoyer", "Whatsapp", "Linkedin", "Visio", "Caution créée", "Propal envoyée"],
  prospection: ["À contacter", "Tentative", "Contact établi", "À relancer", "Ultérieur", "Démo prévue", "Opportunité", "Gagné", "Pas intéressé", "Perdu"],
};

function options(values: string[]) {
  return values.map(value => ({ value, label: value }));
}

export const COMPANY_QUALIFICATION_SCHEMAS: PropertySchema[] = [
  {
    name: "ce_quil_apprecie_chez_gando",
    label: "Ce qu'il apprécie chez Gando",
    type: "enumeration",
    fieldType: "checkbox",
    options: options(qualificationOptions.appreciation),
  },
  {
    name: "objections__retours",
    label: "Objections / Retours",
    type: "enumeration",
    fieldType: "checkbox",
    options: options(qualificationOptions.objections),
  },
  {
    name: "campagne_dacquisition",
    label: "Campagne d'acquisition",
    type: "enumeration",
    fieldType: "select",
    options: qualificationOptions.campaigns.map(([value, label]) => ({ value, label })),
  },
  {
    name: "suite",
    label: "Suite",
    type: "enumeration",
    fieldType: "select",
    options: options(qualificationOptions.suite),
  },
  {
    name: "statut_prospection",
    label: "Statut prospection",
    type: "enumeration",
    fieldType: "select",
    options: options(qualificationOptions.prospection),
  },
];

export type QualificationSchemaResult = {
  available: string[];
  created: string[]; // always empty: the code no longer creates properties
  unavailable: Array<{ name: string; error: string }>;
  missing: string[]; // properties absent from HubSpot, to create by hand
};

// Read-only check of one enumeration property: present, and the expected
// options HubSpot does not have. Nothing is created or modified.
export type PropertyOptionsCheck = {
  name: string;
  present: boolean;
  missingOptions: string[];
};

const CONTACT_PROSPECTION_SCHEMA: PropertySchema = {
  name: "statut_prospection",
  label: "Statut prospection",
  type: "enumeration",
  fieldType: "select",
  options: options(["À prospecter", "En prospection", "Conversation", "RDV booké", "À recycler", "Non qualifié", "Pas intéressé", "Perdu", "Gagné"]),
};

function missingOptions(schema: PropertySchema, current: any) {
  const existing = new Set((current?.options || []).map((option: any) => String(option.value)));
  return schema.options.map(option => option.value).filter(value => !existing.has(value));
}

export async function ensureContactProspectionOptions(): Promise<PropertyOptionsCheck> {
  const current = await hubspotJson(`/crm/properties/2026-03/contacts/${encodeURIComponent(CONTACT_PROSPECTION_SCHEMA.name)}`);
  return { name: CONTACT_PROSPECTION_SCHEMA.name, present: true, missingOptions: missingOptions(CONTACT_PROSPECTION_SCHEMA, current) };
}

export async function ensureCompanyProspectionOptions(): Promise<PropertyOptionsCheck | null> {
  const schema = COMPANY_QUALIFICATION_SCHEMAS.find(property => property.name === "statut_prospection");
  if (!schema) return null;
  const current = await hubspotJson(`/crm/properties/2026-03/companies/${encodeURIComponent(schema.name)}`);
  return { name: schema.name, present: true, missingOptions: missingOptions(schema, current) };
}

export async function ensureCompanyQualificationProperties(): Promise<QualificationSchemaResult> {
  const available: string[] = [];
  const unavailable: Array<{ name: string; error: string }> = [];
  const missing: string[] = [];

  for (const schema of COMPANY_QUALIFICATION_SCHEMAS) {
    try {
      await hubspotJson(`/crm/properties/2026-03/companies/${encodeURIComponent(schema.name)}`);
      available.push(schema.name);
    } catch (error) {
      const e = error as Error & { status?: number };
      if (e.status === 404) {
        missing.push(schema.name);
        unavailable.push({ name: schema.name, error: "Propriété absente de HubSpot, à créer par un administrateur." });
      } else {
        unavailable.push({ name: schema.name, error: e.message || "Impossible de vérifier la propriété" });
      }
    }
  }

  return { available, created: [], unavailable, missing };
}
