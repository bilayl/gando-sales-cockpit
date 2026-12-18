"use client";

import { useState } from "react";
import { CalendarCheck2, CalendarPlus, ExternalLink, UsersRound } from "lucide-react";
import { MeetingsView } from "@/components/meetings-view";
import { SetterMeetingsPanel } from "@/components/setter-meetings-panel";
import { BREVO_MEETING_URL } from "@/lib/brevo-meeting";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

type MeetingsCategory = "setter" | "all";

export function MeetingsCategoryView() {
  const [category, setCategory] = useState<MeetingsCategory>("setter");

  return (
    <div className="min-h-screen">
      <div className="px-5 pt-5 lg:px-7 lg:pt-6">
        <div className="mx-auto max-w-[1500px]">
          <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">CRM</div>
              <h1 className="mt-1 text-2xl font-semibold tracking-[-0.035em]">Rendez-vous</h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
                Suivez les rendez-vous commerciaux et planifiez directement une présentation Gando.
              </p>
            </div>
            <Button asChild className="h-9 gap-2">
              <a
                href={BREVO_MEETING_URL}
                target="_blank"
                rel="noreferrer"
              >
                <CalendarPlus className="h-4 w-4" />
                Planifier un rendez-vous
                <ExternalLink className="h-3.5 w-3.5 opacity-60" />
              </a>
            </Button>
          </div>

          <div className="inline-flex rounded-xl border border-border bg-card p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setCategory("setter")}
              className={cn(
                "flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition",
                category === "setter" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <UsersRound className="h-4 w-4" />
              Rendez-vous setter
            </button>
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={cn(
                "flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition",
                category === "all" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <CalendarCheck2 className="h-4 w-4" />
              Tous les rendez-vous
            </button>
          </div>
        </div>
      </div>

      {category === "setter" ? (
        <SetterMeetingsPanel />
      ) : (
        <div className="meetings-without-gando-presentations">
          <MeetingsView />
          <style>{`
            .meetings-without-gando-presentations [role="tablist"][aria-label="Vues de rendez-vous"] > button:last-child {
              display: none !important;
            }
            .meetings-without-gando-presentations section[aria-label="Indicateurs rendez-vous"] > :last-child {
              display: none !important;
            }
            @media (min-width: 1280px) {
              .meetings-without-gando-presentations section[aria-label="Indicateurs rendez-vous"] {
                grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
              }
            }
          `}</style>
        </div>
      )}
    </div>
  );
}
