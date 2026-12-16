"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CallResultPayload } from "@/lib/crm/call-result-form";
import { queryKeys } from "@/lib/query/query-keys";

// What POST /api/companies/{id}/status sends back: the company as it is now
// (read from HubSpot, rules applied) and the note it wrote. Only the callback
// date is read here.
export type SavedCallResult = {
  company?: { statut?: string; rappel?: string | null; motif?: string | null; tentatives?: number };
  note?: { id: string } | null;
};

// Saves the result of a call: one request to POST /api/companies/{id}/status.
export function useSaveCallResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ companyId, payload }: { companyId: string; payload: CallResultPayload }): Promise<SavedCallResult> => {
      let response: Response;
      try {
        response = await fetch(`/api/companies/${encodeURIComponent(companyId)}/status`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch {
        throw new Error("Connexion impossible : le résultat n’est pas enregistré. Vérifiez votre réseau, puis réessayez.");
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Impossible d’enregistrer le résultat de l’appel");
      return body;
    },
    // The segment queue and the company page read fresh data after the save.
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.companies.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.prospection.allSessions }),
      ]);
    },
  });
}
