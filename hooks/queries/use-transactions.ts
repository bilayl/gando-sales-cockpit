"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  adjustCount,
  moveCard,
  offerValue,
  readBoard,
  readPipelineGroups,
  removeCard,
  setCardOffer,
  STAGE_LOST,
  type Offer,
  type PipelineBoard,
  type PipelineGroups,
  type PipelineSummary,
  type TransactionCard,
} from "@/lib/crm/transactions";
import { queryKeys } from "@/lib/query/query-keys";

const NETWORK_MESSAGE = "Connexion impossible : la transaction n’est pas modifiée. Vérifiez votre réseau, puis réessayez.";

// Un appel JSON. Une réponse en erreur donne le message de la route (règles de TR-4 : transaction
// gagnée ou perdue, Flex vers Contrat signé…).
async function requestJson(url: string, init: RequestInit, failure: string): Promise<unknown> {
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
  return body;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// Les pipelines du sélecteur. Lecture seule.
export function useTransactionPipelines() {
  return useQuery({
    queryKey: queryKeys.transactions.pipelines,
    queryFn: async (): Promise<PipelineGroups> => readPipelineGroups(await requestJson("/api/crm/pipelines", { cache: "no-store" }, "Impossible de charger les pipelines.")),
    staleTime: 60_000,
  });
}

// Le kanban d'un pipeline. Lecture seule.
export function useTransactionBoard(pipeline: PipelineSummary | null) {
  return useQuery({
    queryKey: queryKeys.transactions.board(pipeline?.ref ?? ""),
    enabled: Boolean(pipeline),
    queryFn: async (): Promise<PipelineBoard> => {
      const current = pipeline as PipelineSummary;
      const body = await requestJson(`/api/crm/pipelines/${encodeURIComponent(current.ref)}/deals`, { cache: "no-store" }, "Impossible de charger les transactions.");
      return readBoard(body, current);
    },
    staleTime: 30_000,
  });
}

function updateBoard(queryClient: QueryClient, ref: string, change: (deals: TransactionCard[]) => TransactionCard[]) {
  queryClient.setQueryData<PipelineBoard>(queryKeys.transactions.board(ref), current => (current ? { ...current, deals: change(current.deals) } : current));
}

function updateCount(queryClient: QueryClient, ref: string, delta: number) {
  queryClient.setQueryData<PipelineGroups>(queryKeys.transactions.pipelines, current => (current ? adjustCount(current, ref, delta) : current));
}

// Les écritures de l'écran. Chacune change la liste tout de suite (mise à jour optimiste) puis écrit ;
// un refus remet la carte comme elle était et relance l'erreur de la route. Le kanban n'est pas relu
// juste après une écriture : HubSpot peut encore renvoyer l'ancienne étape et la carte reviendrait en arrière.
export function useTransactionWrites(ref: string) {
  const queryClient = useQueryClient();

  // Glisser une carte dans une autre colonne : seule l'étape est écrite.
  const move = useMutation({
    mutationFn: ({ card, stageKey }: { card: TransactionCard; stageKey: string }) =>
      requestJson(`/api/crm/deals/${encodeURIComponent(card.id)}/stage`, jsonInit("POST", { stageKey }), "Impossible de déplacer la transaction."),
    onMutate: ({ card, stageKey }) => updateBoard(queryClient, ref, deals => moveCard(deals, card.id, stageKey)),
    onError: (_error, { card }) => updateBoard(queryClient, ref, deals => moveCard(deals, card.id, card.stageKey)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.transactions.board(ref), refetchType: "none" }),
  });

  // Menu « Offre » : seule l'offre est écrite.
  const setOffer = useMutation({
    mutationFn: ({ card, offer }: { card: TransactionCard; offer: Offer }) =>
      requestJson(`/api/crm/deals/${encodeURIComponent(card.id)}`, jsonInit("PATCH", { offre: offerValue(offer) }), "Impossible de changer l’offre."),
    onMutate: ({ card, offer }) => updateBoard(queryClient, ref, deals => setCardOffer(deals, card.id, offer)),
    onError: (_error, { card }) => updateBoard(queryClient, ref, deals => setCardOffer(deals, card.id, card.offer)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.transactions.board(ref), refetchType: "none" }),
  });

  // « Marquer comme perdue » : la carte ne disparaît qu'une fois la perte enregistrée (la fenêtre
  // reste ouverte, avec sa saisie, si la route refuse).
  const lose = useMutation({
    mutationFn: ({ card, motif, detail }: { card: TransactionCard; motif: string; detail: string }) =>
      requestJson(`/api/crm/deals/${encodeURIComponent(card.id)}/stage`, jsonInit("POST", { stageKey: STAGE_LOST, motif, ...(detail ? { detail } : {}) }), "Impossible de marquer la transaction comme perdue."),
    onSuccess: (_result, { card }) => {
      updateBoard(queryClient, ref, deals => removeCard(deals, card.id));
      updateCount(queryClient, ref, -1);
      void queryClient.invalidateQueries({ queryKey: queryKeys.transactions.board(ref), refetchType: "none" });
    },
  });

  return { move, setOffer, lose };
}
