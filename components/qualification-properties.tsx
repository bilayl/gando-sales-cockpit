"use client";

import { useEffect, useMemo, useState } from "react";
import { Briefcase, Check, FileText, Globe, Loader2, MapPin, Pencil, SlidersHorizontal, Target, X } from "lucide-react";
import { toast } from "sonner";
import { CompanyLaterFollowupDialog, type LaterFollowupPayload } from "@/components/company-later-followup-dialog";
import { CompanyProspectionStatusEditor } from "@/components/company-prospection-status-editor";
import { CRMProspectionStatusEditor } from "@/components/crm-prospection-status-editor";
import { Badge } from "@/components/ui/badge";
import { useSaveProspectionStatus } from "@/hooks/use-save-call-result";
import { readProspection } from "@/lib/crm/prospection";
import type { ProspectionEditPayload } from "@/lib/crm/prospection-edit-form";

type CRMProperties = Record<string, string | null | undefined>;
type Kind = "contact" | "company";
type FieldType = "text" | "number" | "select" | "multi";
type Option = { value: string; label: string };

const CONTACT_STATUS_OPTIONS: Option[] = ["À prospecter", "En prospection", "Conversation", "RDV booké", "À recycler", "Non qualifié", "Pas intéressé", "Perdu", "Gagné"].map(value => ({ value, label: value }));

type Props = {
  kind: Kind;
  properties: CRMProperties;
  fallbackProperties?: CRMProperties;
  // The status tile only shows the status (no editor): the status changes at the end of a call.
  readOnlyProspection?: boolean;
  // The company has a won deal (deals are not on the company record): it is a customer.
  hasWonDeal?: boolean;
  // Called with the properties the status save changed, so the page around can follow.
  onProspectionSaved?: (changed: CRMProperties) => void;
};

type PropertyDefinition = {
  name: string;
  label?: string;
  type?: string;
  fieldType?: string;
  options?: Option[];
  missing?: boolean;
  error?: string;
};

type FieldSpec = {
  key: string;
  property: string;
  fallbackLabel: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  fallbackProperty?: string;
};

function fieldSpecs(kind: Kind): FieldSpec[] {
  const company = kind === "company";
  const common: FieldSpec[] = [
    { key: "appreciation", property: "ce_quil_apprecie_chez_gando", fallbackLabel: "Ce qu’il apprécie chez Gando", icon: FileText },
    { key: "objections", property: "objections__retours", fallbackLabel: "Objections / Retours", icon: FileText },
    { key: "zip", property: "zip", fallbackLabel: "Code postal", icon: MapPin },
    { key: "campaign", property: "campagne_dacquisition", fallbackLabel: "Campagne d’acquisition", icon: Briefcase },
    { key: "fleet", property: company ? "taille_flotte" : "taille_de_flo", fallbackProperty: "taille_de_flo", fallbackLabel: "Taille de flotte", icon: Briefcase },
    { key: "country", property: company ? "hs_country_code" : "hs_country_region_code", fallbackProperty: "hs_country_region_code", fallbackLabel: "Code pays/région", icon: Globe },
    { key: "suite", property: "suite", fallbackLabel: "Suite", icon: FileText },
    { key: "payment", property: "solution_paiement_reservation", fallbackLabel: "Solution paiement réservation ?", icon: Briefcase },
  ];

  if (company) {
    return [
      { key: "company_name", property: "name", fallbackLabel: "Nom de l’entreprise", icon: Briefcase },
      { key: "prospection", property: "statut_prospection", fallbackLabel: "Statut prospection", icon: SlidersHorizontal },
      ...common,
    ];
  }

  return [
    ...common,
    { key: "prospection", property: "statut_prospection", fallbackLabel: "Statut prospection", icon: SlidersHorizontal },
  ];
}

function splitMulti(value?: string | null) {
  return (value || "").split(";").map(item => item.trim()).filter(Boolean);
}

function resolveType(kind: Kind, spec: FieldSpec, definition?: PropertyDefinition): FieldType {
  if (spec.key === "prospection") return "select";
  if (definition?.fieldType === "checkbox") return "multi";
  if (["select", "radio"].includes(definition?.fieldType || "")) return "select";
  if (definition?.type === "number" || definition?.fieldType === "number") return "number";
  return "text";
}

function valueFor(spec: FieldSpec, kind: Kind, self: CRMProperties, fallback: CRMProperties) {
  if (kind === "company" && spec.key === "prospection") return readProspection({ properties: self }).statut;
  const direct = self[spec.property];
  if (direct !== undefined && direct !== null && String(direct).trim() !== "") return String(direct);
  if (kind === "company") return String(fallback[spec.fallbackProperty || spec.property] || "");
  return "";
}

function displayValue(value: string, options: Option[]) {
  if (!value) return "—";
  const labels = new Map(options.map(option => [option.value, option.label]));
  return splitMulti(value).map(item => labels.get(item) || item).join(" · ");
}

function EditablePropertyCard({
  spec,
  definition,
  type,
  value,
  disabled,
  onSave,
}: {
  spec: FieldSpec;
  definition?: PropertyDefinition;
  type: FieldType;
  value: string;
  disabled?: boolean;
  onSave: (value: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const metadataOptions = definition?.options || [];
  const fallbackOptions = spec.key === "prospection" ? CONTACT_STATUS_OPTIONS : [];
  const options = metadataOptions.length ? metadataOptions : fallbackOptions;
  const multiValues = useMemo(() => new Set(splitMulti(draft)), [draft]);
  const Icon = spec.icon;
  const label = definition?.label || spec.fallbackLabel;

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  async function save() {
    setSaving(true);
    try {
      await onSave(draft);
      setEditing(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Impossible d’enregistrer dans HubSpot");
    } finally {
      setSaving(false);
    }
  }

  function toggleMulti(option: string) {
    const next = new Set(multiValues);
    if (next.has(option)) next.delete(option); else next.add(option);
    setDraft(Array.from(next).join(";"));
  }

  return (
    <div className="group rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-primary/30">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[11px] font-medium text-muted-foreground">
          <Icon size={13} className="shrink-0 text-primary" />
          <span className="truncate">{label}</span>
        </div>
        {!editing ? (
          <button
            type="button"
            disabled={disabled || Boolean(definition?.missing && spec.key !== "prospection")}
            onClick={() => setEditing(true)}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:bg-muted hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
            title={definition?.missing ? definition.error || "Propriété HubSpot indisponible" : `Modifier ${label}`}
          >
            <Pencil size={13} />
          </button>
        ) : null}
      </div>

      {!editing ? (
        <div className="mt-1 whitespace-pre-wrap break-words text-sm font-medium text-foreground">{displayValue(value, options)}</div>
      ) : (
        <div className="mt-2 space-y-2">
          {type === "multi" ? (
            <div className="max-h-52 space-y-1 overflow-y-auto rounded-md border border-border bg-background p-2">
              {options.map(option => {
                const checked = multiValues.has(option.value);
                return (
                  <button key={option.value} type="button" onClick={() => toggleMulti(option.value)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted">
                    <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border ${checked ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
                      {checked ? <Check size={11} /> : null}
                    </span>
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          ) : type === "select" ? (
            <select value={draft} onChange={event => setDraft(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary/55 focus:ring-2 focus:ring-ring/15">
              <option value="">—</option>
              {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ) : (
            <input autoFocus type={type === "number" ? "number" : "text"} value={draft} onChange={event => setDraft(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-primary/55 focus:ring-2 focus:ring-ring/15" />
          )}

          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setEditing(false)} disabled={saving} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X size={14} /></button>
            <button type="button" onClick={save} disabled={saving} className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-60">
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Enregistrer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Same tile as the status editor, without its edit button.
function ReadOnlyStatusTile({ label }: { label: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2 text-[11px] font-medium text-muted-foreground">
        <Target size={13} className="shrink-0 text-primary" />
        <span className="truncate">Statut prospection</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="text-sm font-medium text-foreground">{label || "À qualifier"}</span>
        {label ? <Badge variant="outline" className="h-5 px-1.5 text-[9px]">Actuel</Badge> : null}
      </div>
    </div>
  );
}

export function QualificationProperties({ kind, properties, fallbackProperties = {}, readOnlyProspection = false, hasWonDeal = false, onProspectionSaved }: Props) {
  const [self, setSelf] = useState<CRMProperties>(properties);
  const [fallback, setFallback] = useState<CRMProperties>(fallbackProperties);
  const [definitions, setDefinitions] = useState<Record<string, PropertyDefinition>>({});
  const [metadataLoading, setMetadataLoading] = useState(true);
  const [metadataError, setMetadataError] = useState("");
  const [laterOpen, setLaterOpen] = useState(false);
  const [laterSaving, setLaterSaving] = useState(false);
  const [pendingFollowupStatus, setPendingFollowupStatus] = useState("");
  const saveStatus = useSaveProspectionStatus();

  useEffect(() => setSelf(properties), [properties]);
  useEffect(() => setFallback(fallbackProperties), [fallbackProperties]);

  useEffect(() => {
    let cancelled = false;
    setMetadataLoading(true);
    setMetadataError("");
    fetch(`/api/hubspot/qualification-properties?kind=${kind}`, { cache: "no-store" })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Impossible de charger les propriétés HubSpot");
        if (!cancelled) {
          setDefinitions(Object.fromEntries((data.properties || []).map((property: PropertyDefinition) => [property.name, property])));
        }
      })
      .catch(error => { if (!cancelled) setMetadataError(error instanceof Error ? error.message : "Propriétés HubSpot indisponibles"); })
      .finally(() => { if (!cancelled) setMetadataLoading(false); });
    return () => { cancelled = true; };
  }, [kind]);

  const specs = useMemo(() => fieldSpecs(kind), [kind]);
  const selfId = self.__hubspot_id || self.hs_object_id || "";

  // The status of a company goes through the status route, never through the properties.
  async function saveCompanyStatus(payload: ProspectionEditPayload) {
    if (!selfId) throw new Error("Identifiant HubSpot introuvable.");
    const saved = await saveStatus.mutateAsync({ companyId: String(selfId), payload });
    // What the route says the company is now (rules applied: a date kept or cleared,
    // attempts reset for some statuses). Our own payload only if it sent nothing back.
    const company = saved?.company;
    const changed: CRMProperties = company
      ? {
          statut_prospection: company.statut ?? payload.statut,
          date_de_rappel: company.rappel ?? "",
          motif_ecart: company.motif ?? "",
          ...(typeof company.tentatives === "number" ? { nb_tentatives: String(company.tentatives) } : {}),
        }
      : {
          statut_prospection: payload.statut,
          date_de_rappel: payload.rappel ?? "",
          motif_ecart: payload.statut === "Écarté" ? payload.motif ?? "" : "",
        };
    setSelf(current => ({ ...current, ...changed }));
    onProspectionSaved?.(changed);
    toast.success("Statut prospection mis à jour dans HubSpot.");
  }

  async function saveField(spec: FieldSpec, value: string) {
    if (!selfId) throw new Error("Identifiant HubSpot introuvable.");

    if (kind === "contact" && spec.key === "prospection" && value === "À recycler") {
      setPendingFollowupStatus(value);
      setLaterOpen(true);
      return;
    }

    const patchProperties = { [spec.property]: value };
    const endpoint = kind === "company" ? `/api/companies/${selfId}` : `/api/contacts/${selfId}`;
    const response = await fetch(endpoint, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ properties: patchProperties }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "HubSpot a rejeté la modification");
    setSelf(current => ({ ...current, ...patchProperties, ...(data.properties ?? {}) }));
    toast.success(`${definitions[spec.property]?.label || spec.fallbackLabel} mis à jour dans HubSpot.`);
  }

  async function confirmLater(payload: LaterFollowupPayload) {
    if (!selfId || laterSaving || !pendingFollowupStatus) return;
    setLaterSaving(true);

    try {
      const contactName = [self.firstname, self.lastname].filter(Boolean).join(" ")
        || String(self.email || self.company || "Contact");
      const patchProperties: Record<string, string> = {
        statut_prospection: pendingFollowupStatus,
        date_prochaine_relance: payload.reminderAt,
      };
      if (pendingFollowupStatus === "À recycler") {
        patchProperties.date_recyclage = payload.reminderAt;
      }

      const response = await fetch(`/api/contacts/${selfId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ properties: patchProperties }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Impossible de planifier la relance contact");

      const warnings: string[] = [];

      if (payload.createTask) {
        const taskResponse = await fetch(`/api/contacts/${selfId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "task",
            properties: {
              hs_task_subject: `Rappeler — ${contactName}`,
              hs_task_body: payload.note
                ? `Rappel planifié depuis Gando Sales Cockpit. Contexte : ${payload.note}`
                : "Rappel planifié depuis Gando Sales Cockpit.",
              hs_timestamp: payload.reminderAt,
              hs_task_status: "NOT_STARTED",
              hs_task_priority: "HIGH",
              hs_task_type: "CALL",
              ...(self.hubspot_owner_id ? { hubspot_owner_id: String(self.hubspot_owner_id) } : {}),
            },
          }),
        });
        if (!taskResponse.ok) {
          const taskData = await taskResponse.json().catch(() => ({}));
          warnings.push(taskData.error || "tâche HubSpot non créée");
        }
      }

      if (payload.createCalendarEvent) {
        const calendarResponse = await fetch("/api/calendar/events", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            summary: `Rappeler — ${contactName}`,
            description: [
              "Relance créée depuis Gando Sales Cockpit.",
              self.company ? `Entreprise : ${self.company}` : "",
              payload.note ? `Contexte : ${payload.note}` : "",
              `Contact HubSpot : ${selfId}`,
            ].filter(Boolean).join("\n"),
            start: payload.reminderAt,
            durationMinutes: 30,
          }),
        });
        if (!calendarResponse.ok) {
          const calendarData = await calendarResponse.json().catch(() => ({}));
          warnings.push(calendarData.error || "événement calendrier non créé");
        }
      }

      setSelf(current => ({ ...current, ...patchProperties, ...(data.properties ?? {}) }));
      if (warnings.length) {
        toast.warning(`Relance enregistrée. ${warnings.join(" · ")}`);
      } else {
        toast.success("Relance, tâche et calendrier mis à jour.");
      }

      setLaterOpen(false);
      setPendingFollowupStatus("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Impossible de planifier la relance");
    } finally {
      setLaterSaving(false);
    }
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          <SlidersHorizontal size={14} className="text-primary" /> Qualification commerciale
        </div>
        {metadataLoading ? <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground"><Loader2 size={11} className="animate-spin" /> HubSpot</span> : null}
      </div>
      {kind === "company" ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {readOnlyProspection
            ? "HubSpot est la source de vérité. Le statut se met à jour à la fin de l’appel."
            : "HubSpot est la source de vérité. Le nom et le statut sont modifiables directement ici et synchronisés avec la fiche Entreprise."}
        </p>
      ) : null}
      {metadataError ? <p className="mt-2 rounded-md border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-[11px] text-amber-700 dark:text-amber-300">{metadataError}</p> : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {specs.map(spec => {
          const definition = definitions[spec.property];
          const currentValue = String(valueFor(spec, kind, self, fallback) || "");

          if (spec.key === "prospection" && readOnlyProspection) {
            return (
              <ReadOnlyStatusTile
                key={spec.key}
                label={kind === "company" ? readProspection({ properties: self }, { hasWonDeal }).statut : currentValue}
              />
            );
          }

          if (spec.key === "prospection" && kind === "company") {
            return (
              <CompanyProspectionStatusEditor
                key={spec.key}
                properties={self}
                hasWonDeal={hasWonDeal}
                disabled={!selfId}
                onSave={saveCompanyStatus}
              />
            );
          }

          if (spec.key === "prospection") {
            return (
              <CRMProspectionStatusEditor
                key={spec.key}
                value={currentValue}
                disabled={!selfId}
                onSave={value => saveField(spec, value)}
              />
            );
          }

          return (
            <EditablePropertyCard
              key={spec.key}
              spec={spec}
              definition={definition}
              type={resolveType(kind, spec, definition)}
              value={currentValue}
              disabled={!selfId || metadataLoading || Boolean(metadataError)}
              onSave={value => saveField(spec, value)}
            />
          );
        })}
      </div>

      <CompanyLaterFollowupDialog
        open={laterOpen}
        subjectLabel={[self.firstname, self.lastname].filter(Boolean).join(" ") || String(self.email || self.company || "Ce contact")}
        title="Planifier une relance ultérieure"
        description="Choisis la date de reprise. La relance apparaîtra dans le Cockpit et peut créer une tâche HubSpot ainsi qu’un événement dans sales@gando.app."
        presetMode="long"
        saving={laterSaving}
        onOpenChange={open => {
          setLaterOpen(open);
          if (!open && !laterSaving) setPendingFollowupStatus("");
        }}
        onConfirm={confirmLater}
      />
    </section>
  );
}
