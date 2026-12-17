"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Clock, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePipelines } from "@/hooks/use-book-meeting";
import { BREVO_MEETING_URL } from "@/lib/brevo-meeting";
import type { ContactRecord } from "@/lib/crm/call-result-form";
import {
  MeetingStepError,
  NO_CONTACT_MESSAGE,
  checkMeetingForm,
  defaultMeetingContactId,
  emptyMeetingForm,
  meetingConfirmation,
  meetingContactLabel,
  meetingNoteMaxLength,
  parisToday,
  type MeetingBooked,
  type MeetingBooking,
  type MeetingField,
  type MeetingFormValues,
} from "@/lib/crm/meeting-booked";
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
  // The note already typed in the end-of-call window, so it is not lost.
  initialNote?: string;
  // The segment the session was started on; empty on « Toutes les entreprises ».
  segmentId?: string;
  segmentName?: string;
  // Creates the deal, then saves the call result. A rejection keeps the window open.
  onBook: (booking: MeetingBooking) => Promise<MeetingBooked>;
  // Everything is saved: the parent closes both windows and moves to the next company.
  onBooked: () => void;
};

// « ! » : the global rule `button, input, select, textarea { font: inherit }` (globals.css) beats the
// size utilities, so the sizes of the mockup (14 px) are forced here; 16 px stays on a phone, where a
// smaller field makes iOS zoom the page when it is focused.
const FIELD_CLASS = "flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-base! md:text-sm! shadow-sm transition-colors hover:border-muted-foreground/35 focus-visible:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50";
// The browser's own calendar / clock button covers the whole field (so a tap anywhere opens the
// picker, on a phone too) and is invisible: the icon of the mockup is drawn over it.
const PICKER_CLASS = "appearance-none pr-9 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0";
const SELECT_CLASS = `${FIELD_CLASS} appearance-none pr-9`;
const BUTTON_TEXT_CLASS = "text-sm! font-semibold!";
// leading-[19px]: the line height of the mockup for a 14 px label.
const LABEL_CLASS = "mb-1.5 block text-sm font-semibold leading-[19px]";

export function MeetingBookedDialog({ open, onOpenChange, ...rest }: Props) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        {/* Mounted only while the window is open: every opening starts from an empty form. */}
        <MeetingForm {...rest} saving={saving} setSaving={setSaving} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

// A blank tab opened by the click itself: a browser only allows a tab opened
// during the click, not one opened after the deal request has answered.
function openPendingTab(): Window | null {
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.document.title = "Rendez-vous Gando";
    tab.document.body.style.cssText = "margin:0;padding:32px;font:14px system-ui,sans-serif;color:#52525b";
    tab.document.body.textContent = "Création de la transaction…";
  } catch {
    // A blank tab we cannot write to still works as a placeholder.
  }
  return tab;
}

function showBrevo(tab: Window | null): boolean {
  if (!tab || tab.closed) return false;
  // Brevo is another site: the tab must not keep a handle on the Cockpit.
  tab.opener = null;
  tab.location.href = BREVO_MEETING_URL;
  return true;
}

function MeetingForm({
  company,
  contacts,
  calledContactId,
  calledPhone,
  initialNote = "",
  segmentId,
  segmentName,
  saving,
  setSaving,
  onCancel,
  onBook,
  onBooked,
}: Omit<Props, "open" | "onOpenChange"> & { saving: boolean; setSaving: (saving: boolean) => void; onCancel: () => void }) {
  const pipelineChoice = !segmentId;
  const pipelinesQuery = usePipelines(pipelineChoice);
  const pipelines = pipelineChoice ? pipelinesQuery.data ?? null : null;

  const [values, setValues] = useState<MeetingFormValues>(() => ({
    ...emptyMeetingForm(initialNote),
    contactId: defaultMeetingContactId(contacts ?? [], calledContactId, calledPhone),
  }));
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  // Never send twice, even on a double click: one click, one deal.
  const inFlight = useRef(false);
  // The deal was created by an earlier try whose result could not be saved: the retry finds it
  // already there, but the message still says it was created.
  const dealCreated = useRef(false);

  // The contacts can arrive after the window opens: preselect once they do.
  useEffect(() => {
    if (!contacts?.length) return;
    setValues(current => current.contactId ? current : { ...current, contactId: defaultMeetingContactId(contacts, calledContactId, calledPhone) });
  }, [contacts, calledContactId, calledPhone]);

  // A time that was valid when typed can pass while the window stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const context = useMemo(() => ({ contacts, pipelineChoice, pipelines }), [contacts, pipelineChoice, pipelines]);
  const check = useMemo(() => checkMeetingForm(values, context, now), [values, context, now]);
  const errors = check.ok ? {} : check.errors;
  // Only a refused value gets a message: a field that still waits for its value is just empty.
  const messageOf = (field: MeetingField) => {
    const found = errors[field];
    return found && !found.waiting ? found.message : "";
  };
  const dateMessage = messageOf("date");
  const timeMessage = messageOf("time");
  const noteMessage = messageOf("note");
  // La limite de la route moins le préfixe « RDV le … avec <contact>. » du contact choisi.
  const noteMaxLength = meetingNoteMaxLength(contacts?.find(contact => String(contact.id) === values.contactId) ?? null);
  const noContact = contacts !== null && contacts.length === 0;
  const pipelineError = pipelinesQuery.error instanceof Error ? pipelinesQuery.error.message : "";

  function update(next: Partial<MeetingFormValues>) {
    setValues(current => ({ ...current, ...next }));
    setError("");
  }

  async function submit() {
    if (saving || inFlight.current || !company) return;
    // Check again with the clock of the click: the typed time may have just passed.
    const latest = checkMeetingForm(values, context, new Date());
    if (!latest.ok) {
      setNow(new Date());
      return;
    }
    inFlight.current = true;
    // Before any await: this is the only moment the browser lets a tab open.
    const tab = openPendingTab();
    setSaving(true);
    setError("");
    try {
      const result = await onBook({
        companyId: company.id,
        contactId: String(latest.contact.id),
        startAt: latest.startAt,
        statusNote: latest.statusNote,
        pipeline: latest.pipeline
          ? { kind: "chosen", id: latest.pipeline.id, name: latest.pipeline.name }
          : { kind: "segment", listId: segmentId ?? "", name: segmentName },
      });
      const message = meetingConfirmation(
        { created: result.created || dealCreated.current, pipelineName: result.pipelineName },
        company.properties.name || "",
      );
      if (showBrevo(tab)) {
        toast.success(message);
      } else {
        // The browser refused the tab: the click on the message opens it instead.
        toast.success(message, { action: { label: "Ouvrir Brevo", onClick: () => window.open(BREVO_MEETING_URL, "_blank", "noopener,noreferrer") } });
      }
      onBooked();
    } catch (reason) {
      // Nothing to book in Brevo yet: the blank tab goes away.
      tab?.close();
      if (reason instanceof MeetingStepError && reason.deal?.created) dealCreated.current = true;
      setError(reason instanceof Error ? reason.message : "Impossible de poser le rendez-vous.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const contactList = contacts ?? [];
  const pipelineInfo = segmentName ? `Pipeline : ${segmentName}, étape RDV posé` : "Pipeline du segment, étape RDV posé";

  return (
    <>
      <DialogHeader className="space-y-0">
        <DialogTitle>Rendez-vous posé</DialogTitle>
        <DialogDescription className="sr-only">Renseignez la date, l’heure et le contact du rendez-vous : la transaction est créée, puis la page Brevo s’ouvre pour réserver le créneau.</DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="meeting-date" className={LABEL_CLASS}>Date</label>
          <div className="relative">
            <input
              id="meeting-date"
              type="date"
              value={values.date}
              min={parisToday(now)}
              required
              disabled={saving}
              aria-invalid={Boolean(dateMessage)}
              aria-describedby={dateMessage ? "meeting-date-message" : undefined}
              onChange={event => update({ date: event.target.value })}
              className={cn(FIELD_CLASS, PICKER_CLASS)}
            />
            <CalendarDays size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-[10px] text-muted-foreground" />
          </div>
          {dateMessage ? <p id="meeting-date-message" role="alert" className="mt-1.5 text-xs text-destructive">{dateMessage}</p> : null}
        </div>
        <div>
          <label htmlFor="meeting-time" className={LABEL_CLASS}>Heure</label>
          <div className="relative">
            <input
              id="meeting-time"
              type="time"
              value={values.time}
              required
              disabled={saving}
              aria-invalid={Boolean(timeMessage)}
              aria-describedby={timeMessage ? "meeting-time-message" : undefined}
              onChange={event => update({ time: event.target.value })}
              className={cn(FIELD_CLASS, PICKER_CLASS)}
            />
            <Clock size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-[10px] text-muted-foreground" />
          </div>
          {timeMessage ? <p id="meeting-time-message" role="alert" className="mt-1.5 text-xs text-destructive">{timeMessage}</p> : null}
        </div>
      </div>

      <div>
        <label htmlFor="meeting-contact" className={LABEL_CLASS}>Contact concerné</label>
        {noContact ? (
          <p role="alert" className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">{NO_CONTACT_MESSAGE}</p>
        ) : (
          <div className="relative">
            <select
              id="meeting-contact"
              value={values.contactId}
              required
              disabled={saving || contacts === null}
              onChange={event => update({ contactId: event.target.value })}
              className={SELECT_CLASS}
            >
              {contacts === null ? <option value="">Chargement des contacts…</option> : null}
              {contactList.map(contact => <option key={String(contact.id)} value={String(contact.id)}>{meetingContactLabel(contact)}</option>)}
            </select>
            <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-[10px] opacity-50" />
          </div>
        )}
      </div>

      <div>
        <label htmlFor="meeting-note" className={LABEL_CLASS}>Note <span className="font-normal text-muted-foreground">(facultative)</span></label>
        <textarea
          id="meeting-note"
          rows={3}
          value={values.note}
          maxLength={noteMaxLength}
          disabled={saving}
          aria-invalid={Boolean(noteMessage)}
          aria-describedby={noteMessage ? "meeting-note-message" : undefined}
          onChange={event => update({ note: event.target.value })}
          className="flex min-h-[72px] w-full resize-none rounded-md border border-input bg-card px-3 py-2 text-base! md:text-sm! shadow-sm transition-colors hover:border-muted-foreground/35 focus-visible:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50"
        />
        {noteMessage ? <p id="meeting-note-message" role="alert" className="mt-1.5 text-xs text-destructive">{noteMessage}</p> : null}
      </div>

      {pipelineChoice ? (
        <div>
          <label htmlFor="meeting-pipeline" className={LABEL_CLASS}>Pipeline</label>
          <div className="relative">
            <select
              id="meeting-pipeline"
              value={values.pipelineId}
              required
              disabled={saving || pipelines === null}
              onChange={event => update({ pipelineId: event.target.value })}
              className={SELECT_CLASS}
            >
              <option value="">{pipelines === null && !pipelineError ? "Chargement des pipelines…" : "Choisir un pipeline"}</option>
              {(pipelines ?? []).map(pipeline => <option key={pipeline.id} value={pipeline.id}>{pipeline.name || pipeline.id}</option>)}
            </select>
            <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-[10px] opacity-50" />
          </div>
          {pipelineError ? <p role="alert" className="mt-1.5 text-xs text-destructive">{pipelineError}</p> : null}
        </div>
      ) : (
        <p className="text-xs leading-[17px] text-muted-foreground">{pipelineInfo}</p>
      )}

      {error ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div> : null}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="outline" className={BUTTON_TEXT_CLASS} onClick={onCancel} disabled={saving}>Annuler</Button>
        <Button className={cn(BUTTON_TEXT_CLASS, "gap-1.5")} onClick={() => void submit()} disabled={!check.ok || saving}>
          {saving ? <><Loader2 size={15} className="animate-spin" /> Création…</> : <>Créer la transaction et ouvrir Brevo <ExternalLink size={14} className="opacity-60" /></>}
        </Button>
      </div>
    </>
  );
}
