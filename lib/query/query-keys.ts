type QueryFilters = Record<string, unknown> | undefined;

export const queryKeys = {
  auth: {
    me: ["auth", "me"] as const,
  },
  companies: {
    all: ["companies"] as const,
    list: (filters?: QueryFilters) => ["companies", "list", filters ?? {}] as const,
    detail: (id: string) => ["companies", "detail", id] as const,
  },
  contacts: {
    all: ["contacts"] as const,
    list: (filters?: QueryFilters) => ["contacts", "list", filters ?? {}] as const,
    detail: (id: string) => ["contacts", "detail", id] as const,
  },
  segments: {
    all: ["segments"] as const,
  },
  owners: {
    all: ["owners"] as const,
  },
  prospection: {
    assignments: ["prospection", "assignments"] as const,
    session: (companyIds: string[]) => ["prospection", "session", companyIds] as const,
    // Every session query, whatever the companies it was built for.
    allSessions: ["prospection", "session"] as const,
  },
  kpi: {
    all: ["kpi"] as const,
    scorecard: ["kpi", "ceo-scorecard"] as const,
    liveBusiness: ["kpi", "live-business"] as const,
    decisionIntelligence: ["kpi", "decision-intelligence"] as const,
    period: (period: string) => ["kpi", "period", period] as const,
    view: (view: string) => ["kpi", "view", view] as const,
  },
  pipeline: {
    all: ["pipeline"] as const,
  },
  // Écran Transactions : les pipelines (sélecteur) et le kanban de chacun.
  transactions: {
    all: ["transactions"] as const,
    pipelines: ["transactions", "pipelines"] as const,
    board: (ref: string) => ["transactions", "board", ref] as const,
  },
  agenda: {
    all: ["agenda"] as const,
  },
  tasks: {
    all: ["tasks"] as const,
    list: (filters?: QueryFilters) => ["tasks", "list", filters ?? {}] as const,
  },
} as const;
