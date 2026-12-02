-- Past services: one row per sermon/service, with the transcript and everything put on screen (in `data`).
-- Members of the church can read and write their own. `shared` marks the ones the church lets the Pneuma team use to
-- improve detection; the team reads those with the service role, which bypasses RLS (nothing here grants it to anyone else).
create table public.sessions (
  id text primary key check (id ~ '^[a-z0-9-]{8,40}$'),
  church_id uuid not null references public.churches(id) on delete cascade,
  started_at timestamptz not null,
  shared boolean not null default false,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index sessions_church_started on public.sessions (church_id, started_at desc);
create index sessions_shared on public.sessions (started_at desc) where shared;
alter table public.sessions enable row level security;

create policy "members read their sessions" on public.sessions for select to authenticated using (public.is_member(church_id));
create policy "members add sessions" on public.sessions for insert to authenticated with check (public.is_member(church_id));
create policy "members update their sessions" on public.sessions for update to authenticated
  using (public.is_member(church_id)) with check (public.is_member(church_id));
create policy "owners and admins delete sessions" on public.sessions for delete to authenticated
  using (public.is_member(church_id, array['owner', 'admin']));
