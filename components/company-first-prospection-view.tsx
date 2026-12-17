"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, ListFilter, Loader2, MapPin, PhoneCall, Search } from "lucide-react";
import { CompanyMultiFilter } from "@/components/company-multi-filter";
import { NewCompanyDialog } from "@/components/new-company-dialog";
import { CompanyProspectionBoard, type CompanyStage } from "@/components/company-prospection-board";
import { ProspectionQueueTabs } from "@/components/prospection-queue-tabs";
import { ProspectionSession } from "@/components/prospection-session";
import { PageHeader } from "@/components/cockpit/page-header";
import { ProspectionPageSkeleton } from "@/components/prospection-page-skeleton";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CockpitRole } from "@/components/cockpit-sidebar-shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCompanies, type CompanyRecord as Company } from "@/hooks/queries/use-companies";
import { useOwners, useSegments } from "@/hooks/queries/use-prospection-reference-data";
import { useEnsureSegmentPipeline } from "@/hooks/queries/use-segment-pipeline";
import { useCompanyProspectionParams } from "@/hooks/use-company-prospection-params";
import { companyMatchesFilters } from "@/lib/company-multi-filters";
import { describeProspection } from "@/lib/company-prospection-priority";
import { companyProspection } from "@/lib/crm/company-queue";
import { compareForQueue, queueBucket, type ProspectionStatus } from "@/lib/crm/prospection";
import { countQueueTabs, inQueueTab } from "@/lib/prospection-queue-tabs";
import {
  PROSPECTION_SEGMENT_PREFS_EVENT,
  orderVisibleCompanySegments,
  readProspectionSegmentPreferences,
  type ProspectionSegmentPreferences,
} from "@/lib/prospection-segment-preferences";
import { queryKeys } from "@/lib/query/query-keys";
import { formatDate } from "@/lib/utils";

// Statuses that carry a callback date worth showing in the table.
const REMINDER_STATUSES: ProspectionStatus[] = ["Tentative", "Contact établi", "À relancer"];

function companyLocation(properties: Record<string, string | null | undefined>) {
  return [properties.zip || properties.postal_code, properties.city, properties.state, properties.country].filter(Boolean).join(" · ") || "—";
}

// GAN-2005 : la bascule Base / Pipeline est masquée. Le tableau s'affiche toujours, même si l'adresse
// contient ?view=board. Le kanban n'est plus rendu ; son code est supprimé dans l'epic GAN-1998.
const PIPELINE_VIEW_ENABLED = false;

// FS-3 (panneau « Gérer les segments ») n'est pas encore livré : tant qu'il ne l'est pas, le bouton reste caché.
// Le rôle descend déjà jusqu'ici : le bouton sera réservé aux rôles autres que Commercial.
const SEGMENT_PANEL_AVAILABLE = false;

export function CompanyFirstProspectionView({ role }: { role?: CockpitRole }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    query,
    setQuery,
    segmentId,
    setSegmentId,
    workTab,
    setWorkTab,
    view: requestedView,
    filters,
    setFilters,
  } = useCompanyProspectionParams();
  const view = PIPELINE_VIEW_ENABLED ? requestedView : "table";

  const [segmentPreferences, setSegmentPreferences] = useState<ProspectionSegmentPreferences>({});
  const [newCompanyOpen, setNewCompanyOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [sessionCompanies, setSessionCompanies] = useState<Company[]>([]);
  const [localError, setLocalError] = useState("");
  const [evaluationTime, setEvaluationTime] = useState(Date.now);

  const companiesQuery = useCompanies(segmentId);
  const segmentsQuery = useSegments();
  const ensureSegmentPipeline = useEnsureSegmentPipeline();
  const ownersQuery = useOwners();

  const companies = companiesQuery.data?.results ?? [];
  const owners = ownersQuery.data ?? [];
  const lists = useMemo(
    () => (segmentsQuery.data ?? []).filter(item => item.objectTypeId === "0-2"),
    [segmentsQuery.data],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setEvaluationTime(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const refreshPreferences = () => setSegmentPreferences(readProspectionSegmentPreferences());
    refreshPreferences();
    window.addEventListener(PROSPECTION_SEGMENT_PREFS_EVENT, refreshPreferences);
    window.addEventListener("storage", refreshPreferences);
    return () => {
      window.removeEventListener(PROSPECTION_SEGMENT_PREFS_EVENT, refreshPreferences);
      window.removeEventListener("storage", refreshPreferences);
    };
  }, []);

  const visibleLists = useMemo(() => orderVisibleCompanySegments(lists, segmentPreferences), [lists, segmentPreferences]);

  useEffect(() => {
    if (segmentsQuery.isPending || !segmentsQuery.data) return;
    if (segmentId && !visibleLists.some(item => item.listId === segmentId)) {
      void setSegmentId("");
    }
  }, [segmentId, segmentsQuery.data, segmentsQuery.isPending, setSegmentId, visibleLists]);

  const ownerNames = useMemo(() => Object.fromEntries(owners.map(item => [
    item.id,
    [item.firstName, item.lastName].filter(Boolean).join(" ") || item.email || item.id,
  ])), [owners]);

  const baseFiltered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return companies.filter(company => {
      const p = company.properties;
      const haystack = [p.name, p.domain, p.phone, p.website, p.industry, p.city, p.state, p.country, p.zip, p.postal_code]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return (!needle || haystack.includes(needle))
        && companyMatchesFilters(p, filters, companyProspection(company).statut);
    });
  }, [companies, query, filters]);

  // Le paquet de chaque entreprise vient du module des statuts (queueBucket) : il sert aux compteurs
  // des onglets, au tableau et au démarrage de la session. Les clients n'ont pas de paquet (onglet « Tous »).
  const classified = useMemo(() => {
    const now = new Date(evaluationTime);
    return baseFiltered
      .map(company => {
        const state = companyProspection(company);
        return { company, state, bucket: queueBucket(state, now) };
      })
      .sort((a, b) => compareForQueue(a.state, b.state, now));
  }, [baseFiltered, evaluationTime]);

  const filtered = useMemo(
    () => classified.filter(item => inQueueTab(workTab, item.bucket)).map(item => item.company),
    [classified, workTab],
  );
  const tabCounts = useMemo(() => countQueueTabs(classified.map(item => item.bucket)), [classified]);

  const currentList = visibleLists.find(item => item.listId === segmentId);
  // « <nom du segment> · <nombre d'entreprises> » ; sans segment, toutes les entreprises chargées.
  const segmentLabel = currentList
    ? `${currentList.name} · ${(currentList.size ?? companies.length).toLocaleString("fr-FR")}`
    : `Toutes les entreprises · ${companies.length.toLocaleString("fr-FR")}`;

  // Restore the original company-first session panel. The selected companies
  // come from the shared queue, never from company/SDR assignments.
  // Starting a session only opens the panel: it claims no company or contact.
  function startSession() {
    const sharedCandidates = classified
      .filter(item => item.bucket === "a_appeler")
      .map(item => item.company);
    setSessionCompanies(sharedCandidates);
    setSessionOpen(true);
    // Le pipeline du segment se crée au premier démarrage, sans retarder la session (en cas
    // d'échec, un message discret ; « Toutes les entreprises » n'a pas de pipeline).
    if (segmentId) ensureSegmentPipeline.mutate({ listId: segmentId, name: currentList?.name ?? "" });
  }

  function handleStatusChange(id: string, stage: CompanyStage, updated?: Record<string, string | null | undefined>) {
    queryClient.setQueryData(queryKeys.companies.list({ segmentId }), (current: any) => {
      if (!current?.results) return current;
      return {
        ...current,
        results: current.results.map((company: Company) => {
          if (company.id !== id) return company;
          const fallback: Record<string, string | null | undefined> = {};
          if (stage === "WON") fallback.lifecyclestage = "customer";
          if (stage === "LOST") fallback.hs_lead_status = "UNQUALIFIED";
          if (stage === "LATER" || stage === "FOLLOW_UP") fallback.hs_lead_status = "BAD_TIMING";
          if (["NEW", "OPEN", "ATTEMPTED_TO_CONTACT", "CONNECTED", "OPEN_DEAL"].includes(stage)) fallback.hs_lead_status = stage;
          return { ...company, properties: { ...company.properties, ...fallback, ...(updated || {}) } };
        }),
      };
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.companies.detail(id) });
  }

  const loading = companiesQuery.isPending || segmentsQuery.isPending || ownersQuery.isPending;
  const queryError = [companiesQuery.error, segmentsQuery.error, ownersQuery.error]
    .find(Boolean);
  const error = localError
    || (companiesQuery.data?.truncated ? "Le volume est très important : seuls les 10 000 premiers comptes ont été chargés." : "")
    || (queryError instanceof Error ? queryError.message : "");

  if (loading && !companiesQuery.data) {
    return <ProspectionPageSkeleton />;
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[1440px] min-w-0 flex-col overflow-hidden px-3 py-5 sm:px-5 lg:px-7 lg:py-7">
      <PageHeader
        className="[&>div:first-child>div]:leading-[15px] sm:[&_h1]:leading-[1.5]"
        eyebrow="Prospection"
        title="Entreprises"
        actions={
          <>
            <label htmlFor="prospection-segment" className="sr-only">Segment</label>
            <Select value={segmentId || "__all__"} onValueChange={value => void setSegmentId(value === "__all__" ? "" : value)}>
              <SelectTrigger id="prospection-segment" className="h-8 w-full min-w-[190px] rounded-[6px] text-sm! sm:w-[220px]">
                <SelectValue placeholder="Segment">{segmentLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent className="rounded-[12px]">
                <SelectItem value="__all__" className="rounded-[4px]">Toutes les entreprises</SelectItem>
                {visibleLists.map(list => (
                  <SelectItem key={list.listId} value={list.listId} className="rounded-[4px]">{list.name}{list.size !== undefined ? ` · ${list.size}` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {SEGMENT_PANEL_AVAILABLE && role !== "commercial" ? (
              <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 rounded-[6px] text-xs! font-semibold!">
                <ListFilter /> Gérer les segments
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 rounded-[6px] text-xs! font-semibold!" onClick={() => setNewCompanyOpen(true)}>
              <Building2 /> Ajouter
            </Button>
            <Button type="button" size="sm" className="h-8 gap-1.5 rounded-[6px] text-xs! font-semibold!" onClick={() => void startSession()}>
              <PhoneCall /> Démarrer la session
            </Button>
          </>
        }
      />

      <div className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-border/50 bg-background">
        <ProspectionQueueTabs activeTab={workTab} counts={tabCounts} onTabChange={tab => void setWorkTab(tab)} />

        <div className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border/45 px-3 py-2.5 sm:px-4">
          <CompanyMultiFilter companies={companies} owners={owners} value={filters} onChange={value => void setFilters(value)} />
          <div className="relative min-w-[180px] flex-1 sm:max-w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={event => void setQuery(event.target.value)}
              placeholder="Entreprise, domaine, ville…"
              aria-label="Rechercher une entreprise"
              className="h-8 rounded-[6px] border-0 bg-muted/45 pl-8 text-base! shadow-none focus-visible:ring-1 md:text-sm!"
            />
          </div>
          <span className="ml-auto text-[11px] leading-[15px] text-muted-foreground">{filtered.length.toLocaleString("fr-FR")} entreprise{filtered.length > 1 ? "s" : ""}</span>
        </div>

        {error ? <div className="mx-4 mt-3 rounded-lg bg-destructive/7 px-3 py-2 text-xs text-destructive">{error}</div> : null}

        {view === "board" ? (
          <CompanyProspectionBoard
            companies={filtered}
            ownerNames={ownerNames}
            loading={loading}
            onOpenCompany={id => router.push(`/companies/${id}`)}
            onStatusChange={handleStatusChange}
            onError={setLocalError}
          />
        ) : null}

        {view === "table" ? (
          <div className="min-h-0 min-w-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border/45 minari-scrollbar">
            <Table className="w-full table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-[90px] 2xl:table-cell">Priorité</TableHead>
                  <TableHead className="hidden w-[190px] xl:table-cell">Prochaine action</TableHead>
                  <TableHead>Entreprise</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Localisation</TableHead>
                  <TableHead className="w-[150px]">Statut prospection</TableHead>
                  <TableHead className="hidden w-[150px] lg:table-cell">Rappel prévu</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Contacts</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Deals</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Dernière activité</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={9} className="h-52 text-center"><Loader2 className="mx-auto animate-spin text-muted-foreground" /></TableCell></TableRow>
                ) : filtered.map(company => {
                  const p = company.properties;
                  const state = companyProspection(company);
                  const decision = describeProspection(state, evaluationTime);
                  return (
                    <TableRow key={company.id} className="cursor-pointer" onClick={() => router.push(`/companies/${company.id}`)}>
                      <TableCell className="hidden 2xl:table-cell"><Badge variant={decision.bucket === "ACTIONABLE" ? "secondary" : "outline"}>{decision.priorityLabel}</Badge></TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground">{decision.suggestion}</div>
                          <div className="mt-1 max-w-[240px] text-[10px] leading-4 text-muted-foreground">{decision.reason}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar className="h-7 w-7 rounded-lg bg-muted"><AvatarFallback className="rounded-lg bg-muted text-foreground/70"><Building2 size={13} /></AvatarFallback></Avatar>
                          <div className="min-w-0"><div className="truncate font-medium">{p.name || "Sans nom"}</div><div className="truncate text-[11px] text-muted-foreground">{p.domain || "—"}</div></div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground 2xl:table-cell"><span className="inline-flex items-center gap-1.5"><MapPin size={12} />{companyLocation(p)}</span></TableCell>
                      <TableCell><Badge variant="outline">{state.statut}</Badge></TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{state.rappel && REMINDER_STATUSES.includes(state.statut) ? formatDate(state.rappel) : "—"}</TableCell>
                      <TableCell className="hidden 2xl:table-cell">{p.qualification_contacts_count || p.num_associated_contacts || 0}</TableCell>
                      <TableCell className="hidden 2xl:table-cell">{p.qualification_deals_count || p.num_associated_deals || 0}</TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground 2xl:table-cell">{formatDate(p.qualification_last_activity_at || p.notes_last_updated || p.hs_last_sales_activity_timestamp)}</TableCell>
                    </TableRow>
                  );
                })}
                {!loading && !filtered.length ? (
                  <TableRow><TableCell colSpan={9} className="h-40 text-center text-muted-foreground">Aucune entreprise pour ces filtres.</TableCell></TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </div>

      <ProspectionSession
        open={sessionOpen}
        onOpenChange={setSessionOpen}
        companies={sessionCompanies}
        segmentId={segmentId}
        segmentName={currentList?.name}
        onOpenCompany={id => window.open(`/companies/${encodeURIComponent(id)}`, "_blank", "noopener,noreferrer")}
      />
      <NewCompanyDialog
        open={newCompanyOpen}
        onOpenChange={setNewCompanyOpen}
        onCreated={() => void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all })}
      />
    </div>
  );
}
