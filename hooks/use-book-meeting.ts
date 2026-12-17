"use client";

import { useCallback, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { postStatus, useRefreshAfterSave } from "@/hooks/use-save-call-result";
import {
  bookMeeting,
  readDealOutcome,
  readPipeline,
  readPipelineList,
  type MeetingApi,
  type MeetingBooked,
  type MeetingBooking,
  type MeetingPipeline,
} from "@/lib/crm/meeting-booked";
import { queryKeys } from "@/lib/query/query-keys";

const NETWORK_MESSAGE = "Connexion impossible : le rendez-vous n’est pas enregistré. Vérifiez votre réseau, puis réessayez.";
const STATUS_NETWORK_MESSAGE = "Connexion impossible. Vérifiez votre réseau.";

// Un appel JSON. Une réponse en erreur donne le message de la route.
async function requestJson(url: string, init: RequestInit, failure: string): Promise<{ body: unknown; status: number }> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error(NETWORK_MESSAGE);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : "";
    throw new Error(message || failure);
  }
  return { body, status: response.status };
}

// Les trois routes de la chaîne, dans un seul objet : c'est ici (et dans les
// lecteurs de lib/crm/meeting-booked.ts) que se corrige un écart avec une route.
const meetingApi: MeetingApi = {
  async ensureSegmentPipeline(listId, name) {
    const { body } = await requestJson(
      `/api/crm/segments/${encodeURIComponent(listId)}/pipeline`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) },
      "Impossible de préparer le pipeline du segment.",
    );
    const pipeline = readPipeline(body);
    if (!pipeline) throw new Error("Le pipeline du segment n’a pas été renvoyé : la transaction n’a pas été créée.");
    return pipeline;
  },

  async createDeal(input) {
    const { body, status } = await requestJson(
      "/api/crm/deals",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) },
      "Impossible de créer la transaction.",
    );
    return readDealOutcome(body, status);
  },

  // À cette étape la transaction existe déjà : bookMeeting garde son texte
  // (« Transaction créée, mais… ») et y ajoute seulement la raison de la route.
  // Pas de texte générique ici, il ferait doublon ; et un réseau coupé ne dit pas
  // que le rendez-vous n'est pas enregistré, puisque la transaction l'est.
  saveStatus(companyId, payload) {
    return postStatus(companyId, payload, {
      network: STATUS_NETWORK_MESSAGE,
      failure: "",
    });
  },
};

// Les pipelines gando.pro, pour la session lancée sur « Toutes les entreprises ».
export function usePipelines(enabled: boolean) {
  return useQuery<MeetingPipeline[]>({
    queryKey: queryKeys.crm.pipelines,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { body } = await requestJson("/api/crm/pipelines", { cache: "no-store" }, "Impossible de charger les pipelines.");
      return readPipelineList(body);
    },
  });
}

// Pose un rendez-vous : pipeline du segment, transaction, résultat d'appel.
// Une erreur (MeetingStepError) laisse la fenêtre ouverte, avec sa saisie.
export function useBookMeeting() {
  const refresh = useRefreshAfterSave();
  const queryClient = useQueryClient();
  // Le pipeline de chaque segment ne se demande qu'une fois par session.
  const segmentPipelines = useRef(new Map<string, MeetingPipeline>());

  return useCallback(async (booking: MeetingBooking): Promise<MeetingBooked> => {
    const result = await bookMeeting(booking, meetingApi, segmentPipelines.current);
    // La file et la fiche relisent leurs données ; le résultat est déjà enregistré.
    void refresh();
    void queryClient.invalidateQueries({ queryKey: queryKeys.pipeline.all });
    return result;
  }, [queryClient, refresh]);
}
