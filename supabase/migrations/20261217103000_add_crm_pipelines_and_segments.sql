-- Pipelines de transactions de gando.pro et segments de Prospection.
-- Un segment est une liste HubSpot d'entreprises (objectTypeId 0-2), identifiée par son listId.
-- Création seule : aucun drop, aucun alter sur une table existante. Accès réservé à service_role.
create table if not exists public.crm_pipelines (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  origin text not null default 'gando' check (origin in ('gando', 'hubspot')),
  segment_list_id text unique,
  hubspot_pipeline_id text unique,
  stages jsonb not null,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_pipelines_name_not_blank check (length(btrim(name)) > 0)
);

create table if not exists public.crm_segments (
  list_id text primary key,
  visible boolean not null default true,
  sort_order integer,
  pipeline_id uuid references public.crm_pipelines(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.crm_pipelines enable row level security;
alter table public.crm_segments enable row level security;
revoke all on public.crm_pipelines from public, anon, authenticated;
revoke all on public.crm_segments from public, anon, authenticated;
grant select, insert, update, delete on public.crm_pipelines to service_role;
grant select, insert, update, delete on public.crm_segments to service_role;
