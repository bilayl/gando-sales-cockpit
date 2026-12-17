"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { parseAsString, useQueryState } from "nuqs";
import { ArrowRight, Building2, CalendarClock, Clock3, Loader2, MoreHorizontal, Search, Trophy, XCircle } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/cockpit/page-header";
import { TransactionLostDialog } from "@/components/transaction-lost-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTransactionBoard, useTransactionPipelines, useTransactionWrites } from "@/hooks/queries/use-transactions";
import {
  GANDO_STAGES,
  OFFERS,
  buildColumns,
  cardAction,
  defaultPipeline,
  lostConfirmation,
  ownerFirstName,
  ownerInitial,
  pipelineLabel,
  stageTone,
  type BoardColumn,
  type Offer,
  type PipelineKind,
  type StageColumn,
  type TransactionCard,
} from "@/lib/crm/transactions";
import { cn } from "@/lib/utils";

type Props = {
  // Le rôle Commercial n'a pas accès à la Deal Room : le clic sur une carte ouvre HubSpot.
  canAccessDealRoom: boolean;
};

const EMPTY_COLUMNS: StageColumn[] = [...GANDO_STAGES];

export function TransactionsBoard({ canAccessDealRoom }: Props) {
  const [pipelineParam, setPipelineParam] = useQueryState("pipeline", parseAsString.withDefault(""));
  const [search, setSearch] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [lostCard, setLostCard] = useState<TransactionCard | null>(null);
  const [lostOpen, setLostOpen] = useState(false);

  const pipelinesQuery = useTransactionPipelines();
  const groups = pipelinesQuery.data;
  const selected = useMemo(() => (groups ? defaultPipeline(groups, pipelineParam) : null), [groups, pipelineParam]);
  const boardQuery = useTransactionBoard(selected);
  const board = boardQuery.data;
  const writes = useTransactionWrites(selected?.ref ?? "");

  const columns = useMemo(() => (board ? buildColumns(board.stages, board.deals, search) : []), [board, search]);

  const noPipeline = Boolean(groups) && !selected;
  const error = pipelinesQuery.isError ? pipelinesQuery.error : boardQuery.isError ? boardQuery.error : null;
  const loading = !error && !noPipeline && (pipelinesQuery.isPending || (Boolean(selected) && boardQuery.isPending));

  function retry() {
    if (pipelinesQuery.isError) void pipelinesQuery.refetch();
    else void boardQuery.refetch();
  }

  function track(id: string, saving: boolean) {
    setSavingIds(current => {
      const next = new Set(current);
      if (saving) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // Glisser une carte dans une autre colonne : elle se déplace tout de suite, puis l'étape est enregistrée.
  // Un refus ou une erreur la remet à sa place et affiche le message.
  async function dropOn(stageKey: string) {
    const card = board?.deals.find(item => item.id === dragId);
    setDragId(null);
    setDragOver(null);
    if (!card || card.stageKey === stageKey || savingIds.has(card.id)) return;
    track(card.id, true);
    try {
      await writes.move.mutateAsync({ card, stageKey });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Impossible de déplacer la transaction.");
    } finally {
      track(card.id, false);
    }
  }

  async function chooseOffer(card: TransactionCard, offer: Offer) {
    if (card.offer === offer || savingIds.has(card.id)) return;
    track(card.id, true);
    try {
      await writes.setOffer.mutateAsync({ card, offer });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Impossible de changer l’offre.");
    } finally {
      track(card.id, false);
    }
  }

  async function confirmLost(input: { card: TransactionCard; motif: string; detail: string }) {
    await writes.lose.mutateAsync(input);
    setLostOpen(false);
    toast.success(lostConfirmation(input.card.companyName));
  }

  function askLost(card: TransactionCard) {
    setLostCard(card);
    setLostOpen(true);
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto">
      <div className="mx-auto flex min-h-[560px] w-full max-w-[1440px] min-w-0 flex-1 flex-col px-3 py-5 sm:px-5 lg:px-7 lg:py-7">
        <PageHeader
          className="[&>div:first-child>div]:leading-[15px] sm:[&_h1]:leading-9"
          eyebrow="Transactions"
          title="Pipeline"
          actions={
            <>
              <Select value={selected?.ref ?? ""} onValueChange={value => void setPipelineParam(value)} disabled={!groups || noPipeline}>
                <SelectTrigger aria-label="Pipeline" className="h-8 w-full rounded-[6px] text-sm! sm:w-[220px]">
                  <SelectValue placeholder={pipelinesQuery.isPending ? "Chargement…" : "Aucun pipeline"} />
                </SelectTrigger>
                <SelectContent className="rounded-[12px]">
                  {groups && groups.gando.length > 0 ? (
                    <SelectGroup>
                      <SelectLabel className="px-2">Pipelines gando.pro</SelectLabel>
                      {groups.gando.map(pipeline => <SelectItem key={pipeline.ref} value={pipeline.ref} className="rounded-[4px]">{pipelineLabel(pipeline)}</SelectItem>)}
                    </SelectGroup>
                  ) : null}
                  {groups && groups.gando.length > 0 && groups.hubspot.length > 0 ? <SelectSeparator /> : null}
                  {groups && groups.hubspot.length > 0 ? (
                    <SelectGroup>
                      <SelectLabel className="px-2">Pipelines HubSpot</SelectLabel>
                      {groups.hubspot.map(pipeline => <SelectItem key={pipeline.ref} value={pipeline.ref} className="rounded-[4px]">{pipelineLabel(pipeline)}</SelectItem>)}
                    </SelectGroup>
                  ) : null}
                </SelectContent>
              </Select>
              <label className="relative block w-full sm:w-[220px]">
                <span className="sr-only">Rechercher une entreprise</span>
                <Search size={14} aria-hidden="true" className="absolute left-3 top-[9px] text-muted-foreground" />
                <input
                  type="search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder="Entreprise…"
                  className="block h-8 w-full rounded-[6px] border-0 bg-muted/45 pl-8 pr-3 text-base! outline-none focus-visible:ring-2 focus-visible:ring-ring/15 md:text-sm!"
                />
              </label>
            </>
          }
        />

        <div className="relative mt-3 flex min-h-0 min-w-0 flex-1 flex-col rounded-[12px] border border-border/50 bg-background">
          {error ? (
            <div className="m-4 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
              <span className="min-w-0 flex-1">{error instanceof Error ? error.message : "Impossible de charger les transactions."}</span>
              <Button size="sm" variant="outline" onClick={retry}>Réessayer</Button>
            </div>
          ) : noPipeline ? (
            <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">Aucun pipeline à afficher pour le moment.</div>
          ) : (
            <div className="min-h-0 flex-1 touch-pan-x overflow-x-auto overflow-y-hidden overscroll-x-contain minari-scrollbar">
              <div className="flex h-full w-max min-w-full items-stretch gap-3 p-4">
                {loading
                  ? EMPTY_COLUMNS.map(stage => (
                      <Column key={stage.key} column={{ stage, cards: [] }} kind={selected?.kind ?? "gando"} loading />
                    ))
                  : columns.map(column => (
                      <Column
                        key={column.stage.key}
                        column={column}
                        kind={selected?.kind ?? "gando"}
                        dragId={dragId}
                        isOver={dragOver === column.stage.key}
                        savingIds={savingIds}
                        canAccessDealRoom={canAccessDealRoom}
                        onDragOver={() => setDragOver(column.stage.key)}
                        onDragLeave={() => setDragOver(current => (current === column.stage.key ? null : current))}
                        onDrop={() => void dropOn(column.stage.key)}
                        onDragStart={setDragId}
                        onDragEnd={() => { setDragId(null); setDragOver(null); }}
                        onOffer={chooseOffer}
                        onLost={askLost}
                      />
                    ))}
              </div>
            </div>
          )}
          {loading ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center" role="status" aria-label="Chargement des transactions">
              <Loader2 className="animate-spin text-primary" />
            </div>
          ) : null}
        </div>
      </div>

      <TransactionLostDialog open={lostOpen} onOpenChange={setLostOpen} card={lostCard} onConfirm={confirmLost} />
    </div>
  );
}

function StageIcon({ stage }: { stage: StageColumn }) {
  const tone = stageTone(stage);
  if (tone === "won") return <Trophy size={14} aria-hidden="true" className="shrink-0 text-emerald-500" />;
  if (tone === "lost") return <XCircle size={14} aria-hidden="true" className="shrink-0 text-rose-500" />;
  if (tone === "later") return <Clock3 size={14} aria-hidden="true" className="shrink-0 text-amber-500" />;
  return <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-primary" />;
}

type ColumnProps = {
  column: BoardColumn;
  kind: PipelineKind;
  loading?: boolean;
  dragId?: string | null;
  isOver?: boolean;
  savingIds?: ReadonlySet<string>;
  canAccessDealRoom?: boolean;
  onDragOver?: () => void;
  onDragLeave?: () => void;
  onDrop?: () => void;
  onDragStart?: (id: string) => void;
  onDragEnd?: () => void;
  onOffer?: (card: TransactionCard, offer: Offer) => void;
  onLost?: (card: TransactionCard) => void;
};

function Column({ column, kind, loading, dragId, isOver, savingIds, canAccessDealRoom = false, onDragOver, onDragLeave, onDrop, onDragStart, onDragEnd, onOffer, onLost }: ColumnProps) {
  const tone = stageTone(column.stage);
  const terminal = tone === "won" || tone === "lost";
  return (
    <section
      aria-label={column.stage.label}
      onDragOver={event => { if (dragId) { event.preventDefault(); onDragOver?.(); } }}
      onDragLeave={onDragLeave}
      onDrop={event => { event.preventDefault(); onDrop?.(); }}
      className={cn(
        "flex min-h-[420px] min-w-0 flex-col rounded-[12px] border",
        kind === "hubspot" ? "w-[310px] shrink-0" : "min-w-[260px] flex-1 basis-0",
        isOver ? "border-primary bg-accent/50" : terminal ? "border-border bg-muted/15" : "border-border bg-muted/30",
      )}
    >
      <header className="flex items-center gap-2 p-3">
        <StageIcon stage={column.stage} />
        <h3 className="text-sm font-semibold leading-5">{column.stage.label}</h3>
        <span className="ml-auto inline-flex items-center rounded-[6px] border border-transparent bg-secondary px-2 py-0.5 text-[10px] font-semibold leading-[14px] text-secondary-foreground">{loading ? "–" : column.cards.length}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3 minari-scrollbar">
        {column.cards.map(card => (
          <TransactionCardView
            key={card.id}
            card={card}
            kind={kind}
            stage={column.stage}
            dragging={dragId === card.id}
            saving={Boolean(savingIds?.has(card.id))}
            canAccessDealRoom={canAccessDealRoom}
            onDragStart={() => onDragStart?.(card.id)}
            onDragEnd={() => onDragEnd?.()}
            onOffer={offer => onOffer?.(card, offer)}
            onLost={() => onLost?.(card)}
          />
        ))}
        {!loading && column.cards.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">Aucune transaction</div>
        ) : null}
      </div>
    </section>
  );
}

function TransactionCardView({
  card,
  kind,
  stage,
  dragging,
  saving,
  canAccessDealRoom,
  onDragStart,
  onDragEnd,
  onOffer,
  onLost,
}: {
  card: TransactionCard;
  kind: PipelineKind;
  stage: StageColumn;
  dragging: boolean;
  saving: boolean;
  canAccessDealRoom: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOffer: (offer: Offer) => void;
  onLost: () => void;
}) {
  const action = cardAction(card, kind, stage);
  const top = (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-muted text-primary"><Building2 size={15} aria-hidden="true" /></span>
      <span className="block min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold leading-5">{card.companyName}</span>
        {card.city ? <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">{card.city}</span> : null}
      </span>
      {card.offer || action?.kind === "won" ? (
        <span className="flex shrink-0 flex-col items-end gap-1">
          {card.offer ? <span className="inline-flex items-center rounded-[6px] border border-border bg-card px-2 py-0.5 text-[10px] font-semibold leading-[14px] text-foreground">{card.offer}</span> : null}
          {action?.kind === "won" ? <span className="inline-flex items-center rounded-[6px] border border-green-200 bg-green-50 px-2 py-0.5 text-[10px] font-semibold leading-[14px] text-green-700">Gagné</span> : null}
        </span>
      ) : null}
    </>
  );
  const topClass = "flex w-full items-start gap-2.5 text-left";

  return (
    <article
      draggable={!saving}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = "move";
        // Firefox ne lance pas le glisser sans données.
        event.dataTransfer.setData("text/plain", card.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "cursor-grab rounded-[12px] border border-border bg-card p-3 shadow-sm transition-colors hover:border-primary/30 active:cursor-grabbing",
        (dragging || saving) && "opacity-55",
      )}
    >
      {canAccessDealRoom ? (
        <Link href={`/deal-room/${encodeURIComponent(card.id)}`} draggable={false} className={topClass}>{top}</Link>
      ) : card.hubspotUrl ? (
        <a href={card.hubspotUrl} target="_blank" rel="noreferrer" draggable={false} className={topClass}>{top}</a>
      ) : (
        <div className={topClass}>{top}</div>
      )}

      {action && action.kind !== "won" ? <ActionLine action={action} /> : null}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="grid size-5 shrink-0 place-items-center rounded-[6px] bg-muted text-[10px] font-semibold text-primary">{ownerInitial(card.ownerName)}</span>
          <span className="truncate">{card.ownerName ? ownerFirstName(card.ownerName) : "Non assigné"}</span>
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions sur la transaction ${card.companyName}`}
              className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <MoreHorizontal size={14} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[200px]">
            {canAccessDealRoom ? (
              <DropdownMenuItem asChild>
                <Link href={`/deal-room/${encodeURIComponent(card.id)}`}>Ouvrir la Deal Room</Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Offre</DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent>
                  {OFFERS.map(offer => (
                    <DropdownMenuCheckboxItem key={offer} checked={card.offer === offer} onCheckedChange={() => onOffer(offer)}>{offer}</DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            {kind === "gando" ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onLost}>Marquer comme perdue</DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  );
}

function ActionLine({ action }: { action: Exclude<ReturnType<typeof cardAction>, { kind: "won" } | null> }) {
  if (action.kind === "reschedule") {
    return (
      <div className="mt-3 flex items-center gap-1.5 rounded-[8px] bg-amber-500/10 px-2 py-1.5 text-[11px] leading-[15px] text-amber-700">
        <CalendarClock size={12} aria-hidden="true" className="shrink-0" /><span>{action.label}</span>
      </div>
    );
  }
  const Icon = action.kind === "next_step" ? ArrowRight : CalendarClock;
  return (
    <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium leading-[15px] text-foreground">
      <Icon size={12} aria-hidden="true" className="shrink-0 text-muted-foreground" /><span>{action.label}</span>
    </div>
  );
}

