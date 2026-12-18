-- Pipeline review: shared internal metadata and immutable review snapshots.
create table if not exists public.pipeline_review_meta (
  deal_id text primary key check (length(deal_id) between 1 and 200),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data)='object'),
  updated_at timestamptz not null default now(),
  updated_by text not null
);
create table if not exists public.pipeline_review_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by text not null,
  rows jsonb not null check (jsonb_typeof(rows)='array')
);
create index if not exists pipeline_review_snapshots_created_at_idx on public.pipeline_review_snapshots(created_at desc);
alter table public.pipeline_review_meta enable row level security;
alter table public.pipeline_review_snapshots enable row level security;
revoke all on public.pipeline_review_meta,public.pipeline_review_snapshots from public,anon,authenticated;
grant select,insert,update on public.pipeline_review_meta to service_role;
grant select,insert on public.pipeline_review_snapshots to service_role;
