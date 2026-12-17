"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CallResultPayload } from "@/lib/crm/call-result-form";
import type { ProspectionEditPayload } from "@/lib/crm/prospection-edit-form";
import { queryKeys } from "@/lib/query/query-keys";

// What POST /api/companies/{id}/status sends back: the company as it is now
// (read from HubSpot, rules applied) and the note it wrote. Only the callback
// date is read here.
export type SavedCallResult = {
  company?: { statut?: string; rappel?: string | null; motif?: string | null; tentatives?: number };
  note?: { id: string } | null;
};

// One request to POST /api/companies/{id}/status. A call result sends
// { resultat, … }, an edit of the status from the company page sends { statut, … }.
export async function postStatus(
  companyId: string,
  payload: CallResultPayload | ProspectionEditPayload,
  messages: { network: string; failure: string },
): Promise<SavedCallResult> {
  let response: Response;
  try {
    response = await fetch(`/api/companies/${encodeURIComponent(companyId)}/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(messages.network);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || messages.failure);
  return body;
}

// The segment queue and the company page read fresh data after a save.
export function useRefreshAfterSave() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.companies.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.prospection.allSessions }),
    ]);
  };
}

// Saves the result of a call: one request to POST /api/companies/{id}/status.
export function useSaveCallResult() {
  const refresh = useRefreshAfterSave();

  return useMutation({
    mutationFn: ({ companyId, payload }: { companyId: string; payload: CallResultPayload }) =>
      postStatus(companyId, payload, {
        network: "Connexion impossible : le résultat n’est pas enregistré. Vérifiez votre réseau, puis réessayez.",
        failure: "Impossible d’enregistrer le résultat de l’appel",
      }),
    onSuccess: refresh,
  });
}

// Saves a status chosen on the company page: same route, edit mode.
export function useSaveProspectionStatus() {
  const refresh = useRefreshAfterSave();

  return useMutation({
    mutationFn: ({ companyId, payload }: { companyId: string; payload: ProspectionEditPayload }) =>
      postStatus(companyId, payload, {
        network: "Connexion impossible : le statut n’est pas enregistré. Vérifiez votre réseau, puis réessayez.",
        failure: "Impossible d’enregistrer le statut",
      }),
    onSuccess: refresh,
  });
}
