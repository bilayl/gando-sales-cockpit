"use client";

import { useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LOST_INFO, LOST_REASONS, type TransactionCard } from "@/lib/crm/transactions";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: TransactionCard | null;
  // Enregistre la perte. Un refus laisse la fenêtre ouverte, avec sa saisie, et affiche son message.
  onConfirm: (input: { card: TransactionCard; motif: string; detail: string }) => Promise<void>;
};

// « ! » : la règle globale `button, input, select, textarea { font: inherit }` (globals.css) l'emporte sur
// les tailles de texte ; 16 px reste sur téléphone, où un champ plus petit fait zoomer iOS à la saisie.
const FIELD_CLASS = "flex w-full rounded-md border border-input px-3 text-base! shadow-sm transition-colors hover:border-muted-foreground/35 focus-visible:border-primary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm!";
const LABEL_CLASS = "block text-xs font-semibold leading-[17px] text-muted-foreground";

export function TransactionLostDialog({ open, onOpenChange, card, onConfirm }: Props) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        {/* Montée seulement quand la fenêtre est ouverte : chaque ouverture repart d'un formulaire vide. */}
        <LostForm card={card} saving={saving} setSaving={setSaving} onCancel={() => onOpenChange(false)} onConfirm={onConfirm} />
      </DialogContent>
    </Dialog>
  );
}

function LostForm({
  card,
  saving,
  setSaving,
  onCancel,
  onConfirm,
}: Pick<Props, "card" | "onConfirm"> & { saving: boolean; setSaving: (saving: boolean) => void; onCancel: () => void }) {
  const [motif, setMotif] = useState("");
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  // Une seule perte envoyée, même sur un double clic.
  const inFlight = useRef(false);

  async function submit() {
    if (!card || !motif || saving || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await onConfirm({ card, motif, detail: detail.trim() });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible de marquer la transaction comme perdue.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader className="space-y-0 gap-1.5">
        <DialogTitle>Marquer comme perdue</DialogTitle>
        <DialogDescription className="leading-[19px]">{card?.companyName}</DialogDescription>
      </DialogHeader>

      <div>
        <label htmlFor="lost-motif" className={LABEL_CLASS}>Motif</label>
        <div className="relative mt-1.5">
          <select
            id="lost-motif"
            value={motif}
            required
            disabled={saving}
            onChange={event => { setMotif(event.target.value); setError(""); }}
            className={`${FIELD_CLASS} h-9 appearance-none bg-card py-1 pr-9`}
          >
            <option value="">Choisir un motif</option>
            {LOST_REASONS.map(reason => <option key={reason.value} value={reason.value}>{reason.label}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-[10px] opacity-50" />
        </div>
      </div>

      <div>
        <label htmlFor="lost-detail" className={LABEL_CLASS}>Détail</label>
        <textarea
          id="lost-detail"
          rows={3}
          value={detail}
          disabled={saving}
          onChange={event => { setDetail(event.target.value); setError(""); }}
          className={`${FIELD_CLASS} mt-1.5 resize-none bg-muted/30 py-2 leading-5`}
        />
        <p className="mt-2 text-xs leading-4 text-muted-foreground">{LOST_INFO}</p>
      </div>

      {error ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div> : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" className="text-sm! font-semibold!" onClick={onCancel} disabled={saving}>Annuler</Button>
        <Button variant="destructive" className="text-sm! font-semibold!" onClick={() => void submit()} disabled={!motif || saving}>
          {saving ? <Loader2 size={15} className="animate-spin" /> : null} Marquer comme perdue
        </Button>
      </div>
    </>
  );
}
