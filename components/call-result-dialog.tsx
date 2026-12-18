"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, CalendarCheck2, CalendarClock, CheckCircle2, Loader2, MessageSquare, PhoneOff, UserX, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  CALL_RESULT_FIELDS,
  checkCallResultForm,
  chooseCallResult,
  contactLabel,
  defaultContactId,
  emptyCallResultForm,
  formatReminderWithDay,
  previewReminder,
  reminderShortcuts,
  type CallResultFormValues,
  type CallResultPayload,
  type ContactRecord,
} from "@/lib/crm/call-result-form";
import { CALL_RESULTS, DISCARD_REASONS, DISCARD_REASON_LABELS, type CallResult } from "@/lib/crm/prospection";
import { cn } from "@/lib/utils";

type Company = { id: string; properties: Record<string, string | null | undefined> };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company: Company | null;
  // Contacts of the company; null while they are not loaded.
  contacts: ContactRecord[] | null;
  // The contact and number of the call, to preselect « Contact concerné ».
  calledContactId?: string | null;
  calledPhone?: string | null;
  // Saves the result. A rejection keeps the window open and shows its message.
  onSave: (payload: CallResultPayload) => Promise<void>;
  // « RDV posé » saves nothing here: the meeting window opens over this one and
  // does the saving once the deal exists. Without it, « RDV posé » saves directly.
  onBookMeeting?: (payload: CallResultPayload) => void;
};

const RESULT_ICONS: Record<CallResult, LucideIcon> = {
  RDV_POSE: CalendarCheck2,
  A_RAPPELER: CalendarClock,
  ECHANGE_A_SUIVRE: MessageSquare,
  PAS_DE_REPONSE: PhoneOff,
  MAUVAIS_CONTACT: UserX,
  ECARTER: Ban,
};

const FIELD_CLASS = "flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm transition-colors hover:border-muted-foreground/35 focus-visible:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50";
const LABEL_CLASS = "mb-1.5 block text-sm font-semibold";

export function CallResultDialog({ open, onOpenChange, company, contacts, calledContactId, calledPhone, onSave, onBookMeeting }: Props) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        {/* Mounted only while the window is open: every opening starts from an empty form. */}
        <CallResultForm
          company={company}
          contacts={contacts}
          calledContactId={calledContactId}
          calledPhone={calledPhone}
          saving={saving}
          setSaving={setSaving}
          onCancel={() => onOpenChange(false)}
          onSave={onSave}
          onBookMeeting={onBookMeeting}
        />
      </DialogContent>
    </Dialog>
  );
}

function CallResultForm({
  company,
  contacts,
  calledContactId,
  calledPhone,
  saving,
  setSaving,
  onCancel,
  onSave,
  onBookMeeting,
}: Omit<Props, "open" | "onOpenChange"> & { saving: boolean; setSaving: (saving: boolean) => void; onCancel: () => void }) {
  const [values, setValues] = useState<CallResultFormValues>(() => ({
    ...emptyCallResultForm(),
    contactId: defaultContactId(contacts ?? [], calledContactId, calledPhone),
  }));
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  // « Pas de réponse » counts an attempt on the server: never send twice, even on a double click.
  const inFlight = useRef(false);

  // The contacts can arrive after the window opens: preselect once they do.
  useEffect(() => {
    if (!contacts?.length) return;
    setValues(current => current.contactId ? current : { ...current, contactId: defaultContactId(contacts, calledContactId, calledPhone) });
  }, [contacts, calledContactId, calledPhone]);

  // A date that was valid when typed can pass while the window stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const resultat = values.resultat;
  const fields = resultat ? CALL_RESULT_FIELDS[resultat] : null;
  const check = useMemo(() => checkCallResultForm(values, company, now), [values, company, now]);
  const automaticReminder = useMemo(
    () => (fields?.rappelAutomatique && resultat ? formatReminderWithDay(previewReminder(company, resultat, now)) : ""),
    [fields, resultat, company, now],
  );
  const contactList = contacts ?? [];
  const showContact = Boolean(fields?.contact && contactList.length > 0);

  function update(next: Partial<CallResultFormValues>) {
    setValues(current => ({ ...current, ...next }));
    setError("");
  }

  async function submit() {
    if (saving || inFlight.current) return;
    // Check again with the clock of the click: the typed date may have just passed.
    const latest = checkCallResultForm(values, company, new Date());
    if (!latest.ok) {
      setNow(new Date());
      return;
    }
    if (latest.payload.resultat === "RDV_POSE" && onBookMeeting) {
      // Nothing is written yet: this window stays open under the meeting window.
      onBookMeeting(latest.payload);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(latest.payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le résultat de l’appel");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  // A message under a field: red once the user typed something wrong, plain
  // while the field is still waiting for its value.
  const rappelMessage = !check.ok && check.field === "rappel" ? check.message : "";
  const motifMessage = !check.ok && check.field === "motif" ? check.message : "";

  return (
    <>
      <DialogHeader>
        <DialogTitle>Comment s’est terminé l’appel ?</DialogTitle>
        <DialogDescription className="sr-only">Choisissez le résultat de l’appel, puis renseignez les champs demandés.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Résultat de l’appel">
        {CALL_RESULTS.map(item => {
          const Icon = RESULT_ICONS[item.value];
          const active = resultat === item.value;
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              disabled={saving}
              onClick={() => { setValues(current => chooseCallResult(current, item.value, company, new Date())); setError(""); }}
              className={cn(
                "flex items-center gap-3 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                active ? "border-primary bg-primary/[0.06] ring-1 ring-primary/20" : "border-border bg-card hover:bg-muted/50",
              )}
            >
              <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
                <Icon size={17} aria-hidden="true" />
              </span>
              <span className="text-sm font-semibold">{item.label}</span>
            </button>
          );
        })}
      </div>

      {fields?.rappel ? (
        <div>
          <label htmlFor="call-result-rappel" className={LABEL_CLASS}>Date de rappel</label>
          <Input
            id="call-result-rappel"
            type="datetime-local"
            value={values.rappel}
            required={fields.rappel === "required"}
            disabled={saving}
            aria-invalid={Boolean(rappelMessage && values.rappel)}
            aria-describedby={rappelMessage ? "call-result-rappel-message" : undefined}
            onChange={event => update({ rappel: event.target.value })}
          />
          {rappelMessage ? (
            <p id="call-result-rappel-message" role={values.rappel ? "alert" : undefined} className={cn("mt-1.5 text-xs", values.rappel ? "text-destructive" : "text-muted-foreground")}>{rappelMessage}</p>
          ) : null}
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

      {fields?.rappelAutomatique && automaticReminder ? (
        <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          Rappel automatique : <span className="font-semibold text-foreground">{automaticReminder}</span>
        </p>
      ) : null}

      {fields?.motif ? (
        <div>
          <label htmlFor="call-result-motif" className={LABEL_CLASS}>Motif</label>
          <select
            id="call-result-motif"
            value={values.motif}
            required
            disabled={saving}
            aria-describedby={motifMessage ? "call-result-motif-message" : undefined}
            onChange={event => update({ motif: event.target.value })}
            className={FIELD_CLASS}
          >
            <option value="">Choisir un motif</option>
            {DISCARD_REASONS.map(reason => <option key={reason} value={reason}>{DISCARD_REASON_LABELS[reason]}</option>)}
          </select>
          {motifMessage ? <p id="call-result-motif-message" className={cn("mt-1.5 text-xs", values.motif ? "text-destructive" : "text-muted-foreground")}>{motifMessage}</p> : null}
        </div>
      ) : null}

      {showContact ? (
        <div>
          <label htmlFor="call-result-contact" className={LABEL_CLASS}>Contact concerné</label>
          <select
            id="call-result-contact"
            value={values.contactId}
            disabled={saving || contactList.length === 1}
            onChange={event => update({ contactId: event.target.value })}
            className={FIELD_CLASS}
          >
            {contactList.length > 1 ? <option value="">Choisir un contact</option> : null}
            {contactList.map(contact => <option key={String(contact.id)} value={String(contact.id)}>{contactLabel(contact)}</option>)}
          </select>
        </div>
      ) : null}

      {resultat ? (
        <div>
          <label htmlFor="call-result-note" className={LABEL_CLASS}>Note <span className="font-normal text-muted-foreground">(facultatif)</span></label>
          <Input id="call-result-note" value={values.note} disabled={saving} onChange={event => update({ note: event.target.value })} />
        </div>
      ) : null}

      {error ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div> : null}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onCancel} disabled={saving}>Annuler</Button>
        <Button onClick={() => void submit()} disabled={!check.ok || saving}>
          {saving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Enregistrer
        </Button>
      </div>
    </>
  );
}
