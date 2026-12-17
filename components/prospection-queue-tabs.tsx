"use client";

import { CalendarClock, CircleSlash2, List, PhoneCall, Target } from "lucide-react";
import { cn } from "@/lib/utils";
import { QUEUE_TABS, QUEUE_TAB_TEXTS, type QueueTab } from "@/lib/prospection-queue-tabs";

const ICONS: Record<QueueTab, typeof PhoneCall> = {
  a_appeler: PhoneCall,
  plus_tard: CalendarClock,
  rdv_poses: Target,
  ecartes: CircleSlash2,
  tous: List,
};

type Props = {
  activeTab: QueueTab;
  counts: Record<QueueTab, number>;
  onTabChange: (tab: QueueTab) => void;
};

// La rangée d'onglets de la file : icône, libellé, compteur et sous-titre.
export function ProspectionQueueTabs({ activeTab, counts, onTabChange }: Props) {
  return (
    <section aria-label="File d’appels" className="border-b border-border bg-card">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
        {QUEUE_TABS.map(tab => {
          const Icon = ICONS[tab];
          const active = activeTab === tab;
          const { label, description } = QUEUE_TAB_TEXTS[tab];
          return (
            <button
              key={tab}
              type="button"
              aria-pressed={active}
              onClick={() => onTabChange(tab)}
              className={cn(
                "flex min-w-0 items-center gap-3 border-r border-border px-4 py-3 text-left transition-colors last:border-r-0 hover:bg-muted/50",
                active && "bg-primary/[0.06]",
              )}
            >
              <span className={cn(
                "grid size-8 shrink-0 place-items-center rounded-[8px] border border-border bg-background text-muted-foreground",
                active && "border-primary/30 bg-primary/10 text-primary",
              )}>
                <Icon size={15} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className={cn("truncate text-sm font-semibold leading-[19px]", active && "text-primary")}>{label}</span>
                  <span className="text-sm font-bold leading-[19px] tabular-nums text-foreground">{counts[tab]}</span>
                </span>
                <span className="block truncate text-[11px] leading-[15px] text-muted-foreground">{description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
