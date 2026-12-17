"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchAllPagedResults } from "@/lib/fetch-all-paged-results";
import { queryKeys } from "@/lib/query/query-keys";
import type { ProspectionSummary } from "@/lib/crm/company-queue";

export type CompanyRecord = {
  id: string;
  properties: Record<string, string | null | undefined>;
  // Computed by the segment route from the status module (read only). Absent
  // from the « all companies » list, where the screens read the properties.
  prospection?: ProspectionSummary;
};

type CompaniesResult = {
  results: CompanyRecord[];
  total: number;
  truncated: boolean;
};

export function useCompanies(segmentId = "") {
  return useQuery({
    queryKey: queryKeys.companies.list({ segmentId }),
    queryFn: async (): Promise<CompaniesResult> => {
      const params = new URLSearchParams();
      if (segmentId) params.set("segmentId", segmentId);
      return fetchAllPagedResults<CompanyRecord>(`/api/companies?${params.toString()}`);
    },
    staleTime: 45_000,
    // La liste se recharge au retour sur l'onglet du navigateur (plus de bouton « Synchroniser ») :
    // le client par défaut du Cockpit désactive ce rechargement, on le réactive ici.
    refetchOnWindowFocus: true,
  });
}
