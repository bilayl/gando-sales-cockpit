"use client";

import { useEffect } from "react";
import {
  createParser,
  parseAsArrayOf,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import type { CompanyFilters, CompanyFilterKey } from "@/lib/company-multi-filters";
import { DEFAULT_QUEUE_TAB, readQueueTab, type QueueTab } from "@/lib/prospection-queue-tabs";

const views = ["table", "board"] as const;
const SEGMENT_STORAGE_KEY = "gando-prospection-segment";

// L'onglet de la file. Une ancienne valeur de l'adresse (ACTIONABLE, OPPORTUNITY…) est lue et traduite.
const workTab = createParser<QueueTab>({
  parse: value => readQueueTab(value),
  serialize: value => value,
});

const parsers = {
  q: parseAsString.withDefault(""),
  segment: parseAsString.withDefault(""),
  work: workTab.withDefault(DEFAULT_QUEUE_TAB),
  view: parseAsStringLiteral(views).withDefault("table"),
  zip: parseAsArrayOf(parseAsString).withDefault([]),
  city: parseAsArrayOf(parseAsString).withDefault([]),
  state: parseAsArrayOf(parseAsString).withDefault([]),
  country: parseAsArrayOf(parseAsString).withDefault([]),
  industry: parseAsArrayOf(parseAsString).withDefault([]),
  owner: parseAsArrayOf(parseAsString).withDefault([]),
  stage: parseAsArrayOf(parseAsString).withDefault([]),
  prospectionStatus: parseAsArrayOf(parseAsString).withDefault([]),
  fleetSize: parseAsArrayOf(parseAsString).withDefault([]),
};

const FILTER_KEYS: CompanyFilterKey[] = [
  "zip",
  "city",
  "state",
  "country",
  "industry",
  "owner",
  "stage",
  "prospectionStatus",
  "fleetSize",
];

export function useCompanyProspectionParams() {
  const [params, setParams] = useQueryStates(parsers, {
    history: "replace",
    shallow: true,
    clearOnDefault: true,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (params.segment) {
      window.localStorage.setItem(SEGMENT_STORAGE_KEY, params.segment);
      return;
    }

    const savedSegment = window.localStorage.getItem(SEGMENT_STORAGE_KEY);
    if (savedSegment) void setParams({ segment: savedSegment });
  }, [params.segment, setParams]);

  const filters: CompanyFilters = {};
  for (const key of FILTER_KEYS) {
    const values = params[key];
    if (values?.length) filters[key] = values;
  }

  async function setFilters(filters: CompanyFilters) {
    await setParams({
      zip: filters.zip?.length ? filters.zip : null,
      city: filters.city?.length ? filters.city : null,
      state: filters.state?.length ? filters.state : null,
      country: filters.country?.length ? filters.country : null,
      industry: filters.industry?.length ? filters.industry : null,
      owner: filters.owner?.length ? filters.owner : null,
      stage: filters.stage?.length ? filters.stage : null,
      prospectionStatus: filters.prospectionStatus?.length ? filters.prospectionStatus : null,
      fleetSize: filters.fleetSize?.length ? filters.fleetSize : null,
    });
  }

  return {
    query: params.q,
    setQuery: (q: string) => setParams({ q: q || null }),
    segmentId: params.segment,
    setSegmentId: (segment: string) => {
      if (typeof window !== "undefined") {
        if (segment) window.localStorage.setItem(SEGMENT_STORAGE_KEY, segment);
        else window.localStorage.removeItem(SEGMENT_STORAGE_KEY);
      }
      return setParams({ segment: segment || null });
    },
    workTab: params.work,
    setWorkTab: (work: QueueTab) => setParams({ work }),
    view: params.view,
    setView: (view: "table" | "board") => setParams({ view }),
    filters,
    setFilters,
  };
}
