"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarCheck2,
  CalendarClock,
  Check,
  CircleSlash2,
  Loader2,
  MessageSquare,
  Pencil,
  PhoneCall,
  Search,
  Target,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { reminderShortcuts } from "@/lib/crm/call-result-form";
import {
  PROSPECTION_EDIT_FIELDS,
  checkProspectionEdit,
  chooseEditStatus,
  editValuesOf,
  hasEditChanges,
  prospectionInfoLine,
  type ProspectionEditPayload,
  type ProspectionEditValues,
} from "@/lib/crm/prospection-edit-form";
import { DISCARD_REASONS, DISCARD_REASON_LABELS, PROSPECTION_STATUSES, readProspection, type ProspectionStatus } from "@/lib/crm/prospection";
import { cn } from "@/lib/utils";

type Props = {
  // The company's HubSpot properties.
  properties: Record<string, string | null | undefined>;
  // The company has a won deal (deals are not on the company record).
  hasWonDeal?: boolean;
  disabled?: boolean;
  // Saves the status. A rejection closes the window and its message shows under the tile.
  onSave: (payload: ProspectionEditPayload) => Promise<void>;
};

const STATUS_META: Record<ProspectionStatus, { description: string; icon: LucideIcon }> = {
  "À contacter": { description: "Compte à appeler ou qualifier.", icon: Search },
  "Tentative": { description: "Une tentative a eu lieu, sans échange.", icon: PhoneCall },
  "Contact établi": { description: "Un échange a eu lieu avec le prospect.", icon: MessageSquare },
  "À relancer": { description: "Une nouvelle prise de contact est prévue.", icon: CalendarClock },
  "RDV posé": { description: "Un rendez-vous est planifié.", icon: CalendarCheck2 },
  "Écarté": { description: "Le compte sort de la prospection active.", icon: CircleSlash2 },
};

const FIELD_CLASS = "flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm transition-colors hover:border-muted-foreground/35 focus-visible:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50";
const LABEL_CLASS = "mb-1.5 block text-sm font-semibold";

export function CompanyProspectionStatusEditor({ properties, hasWonDeal = false, disabled = false, onSave }: Props) {
  const state = readProspection({ properties }, { hasWonDeal });
  const original = useMemo(
    () => editValuesOf(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the state is rebuilt on every render, its fields are what counts
    [state.statut, state.rappel, state.motif, state.tentatives, state.client],
  );
  const info = prospectionInfoLine(state);

  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<ProspectionEditValues>(original);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  // After a refusal by the route the window closes: reopening it brings back what was typed.
  const keepDraft = useRef(false);
  // Never send twice, even on a double click.
  const inFlight = useRef(false);

  useEffect(() => {
    if (!open && !keepDraft.current) setValues(original);
  }, [original, open]);

  // A date that was valid when typed can pass while the window stays open.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const statut = values.statut;
  const fields = statut ? PROSPECTION_EDIT_FIELDS[statut] : null;
  const check = useMemo(() => checkProspectionEdit(values, now), [values, now]);
  const changed = hasEditChanges(values, original);

  function openEditor() {
    if (!keepDraft.current) setValues(original);
    keepDraft.current = false;
    setAttempted(false);
    setNow(new Date());
    setOpen(true);
  }

  function cancel() {
    keepDraft.current = false;
    setError("");
    setOpen(false);
  }

  function update(next: Partial<ProspectionEditValues>) {
    setValues(current => ({ ...current, ...next }));
  }

  async function submit() {
    if (saving || inFlight.current || !changed) return;
    // Check again with the clock of the click: the typed date may have just passed.
    const latest = checkProspectionEdit(values, new Date());
    if (!latest.ok) {
      setAttempted(true);
      setNow(new Date());
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(latest.payload);
      keepDraft.current = false;
      setOpen(false);
    } catch (reason) {
      // The displayed status never changed: the message goes under the tile.
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le statut");
      keepDraft.current = true;
      setOpen(false);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const rappelMessage = !check.ok && check.field === "rappel" ? check.message : "";
  const motifMessage = !check.ok && check.field === "motif" ? check.message : "";

  return (
    <>
      <div>
        <div className="group rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-primary/30">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[11px] font-medium text-muted-foreground">
              <Target size={13} className="shrink-0 text-primary" />
              <span className="truncate">Statut prospection</span>
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={openEditor}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:bg-muted hover:text-primary focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
              title="Modifier le statut"
              aria-label="Modifier le statut de prospection"
            >
              <Pencil size={13} />
            </button>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{state.statut}</span>
            <Badge variant="outline" className="h-5 px-1.5 text-[9px]">Actuel</Badge>
            {state.client ? <Badge variant="secondary" className="h-5 px-1.5 text-[9px]">Client</Badge> : null}
          </div>
          {info ? <div className="mt-1 text-[11px] text-muted-foreground">{info}</div> : null}
        </div>
        {error ? <p role="alert" className="mt-1.5 text-[11px] text-destructive">{error}</p> : null}
      </div>

      <Dialog open={open} onOpenChange={next => { if (saving) return; if (next) setOpen(true); else cancel(); }}>
        <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Modifier le statut de prospection</DialogTitle>
            <DialogDescription>
              Choisissez le statut à appliquer à cette entreprise. La modification est enregistrée dans HubSpot avec une note « Prospection modifiée ».
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Statut de prospection">
            {PROSPECTION_STATUSES.map(item => {
              const { icon: Icon, description } = STATUS_META[item];
              const active = statut === item;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  disabled={saving}
                  onClick={() => { setValues(current => chooseEditStatus(current, item, original)); setAttempted(false); }}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                    active ? "border-primary bg-primary/[0.06] ring-1 ring-primary/20" : "border-border bg-card hover:bg-muted/50",
                  )}
                >
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="block text-sm font-semibold">{item}</span>
                      {original.statut === item ? <Badge variant="outline" className="text-[9px]">Actuel</Badge> : null}
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{description}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {fields?.rappel ? (
            <div>
              <label htmlFor="prospection-edit-rappel" className={LABEL_CLASS}>Date de rappel <span className="font-normal text-muted-foreground">(facultatif)</span></label>
              <Input
                id="prospection-edit-rappel"
                type="datetime-local"
                value={values.rappel}
                disabled={saving}
                aria-invalid={Boolean(rappelMessage)}
                aria-describedby={rappelMessage ? "prospection-edit-rappel-message" : undefined}
                onChange={event => update({ rappel: event.target.value })}
              />
              {rappelMessage ? <p id="prospection-edit-rappel-message" role="alert" className="mt-1.5 text-xs text-destructive">{rappelMessage}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                {reminderShortcuts(now).map((shortcut, index) => (
                  // The value is computed at the click, not when the window was drawn.
                  <Button key={shortcut.label} type="button" size="sm" variant="outline" disabled={saving} onClick={() => update({ rappel: reminderShortcuts(new Date())[index].value })}>
                    {shortcut.label}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          {fields?.motif ? (
            <div>
              <label htmlFor="prospection-edit-motif" className={LABEL_CLASS}>Motif <span className="font-normal text-muted-foreground">(obligatoire)</span></label>
              <select
                id="prospection-edit-motif"
                value={values.motif}
                required
                disabled={saving}
                aria-invalid={Boolean(motifMessage && (attempted || values.motif))}
                aria-describedby={motifMessage ? "prospection-edit-motif-message" : undefined}
                onChange={event => update({ motif: event.target.value })}
                className={FIELD_CLASS}
              >
                <option value="">Choisir un motif</option>
                {DISCARD_REASONS.map(reason => <option key={reason} value={reason}>{DISCARD_REASON_LABELS[reason]}</option>)}
              </select>
              {motifMessage && (attempted || values.motif) ? <p id="prospection-edit-motif-message" role="alert" className="mt-1.5 text-xs text-destructive">{motifMessage}</p> : null}
            </div>
          ) : null}

          {statut ? (
            <div>
              <label htmlFor="prospection-edit-note" className={LABEL_CLASS}>Note <span className="font-normal text-muted-foreground">(facultatif)</span></label>
              <Input id="prospection-edit-note" value={values.note} disabled={saving} onChange={event => update({ note: event.target.value })} />
            </div>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={cancel} disabled={saving}>Annuler</Button>
            <Button onClick={() => void submit()} disabled={saving || !changed}>
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              Enregistrer le statut
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
