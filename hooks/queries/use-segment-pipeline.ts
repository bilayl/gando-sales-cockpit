"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

export const SEGMENT_PIPELINE_FAILURE =
  "Le pipeline du segment n'a pas pu être créé. Il sera créé au prochain démarrage.";

// Crée le pipeline d'un segment s'il n'existe pas encore (la route renvoie le pipeline existant sinon).
// Ne bloque jamais la session : en cas d'échec, un message discret, et la création sera retentée au
// prochain démarrage. Le message est dans le hook, pas dans l'appel, pour s'afficher même si
// l'écran est quitté avant la réponse.
export function useEnsureSegmentPipeline() {
  return useMutation({
    mutationFn: async ({ listId, name }: { listId: string; name: string }) => {
      const response = await fetch(`/api/crm/segments/${encodeURIComponent(listId)}/pipeline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error(`Création du pipeline refusée (${response.status}).`);
    },
    onError: () => {
      toast(SEGMENT_PIPELINE_FAILURE);
    },
  });
}
