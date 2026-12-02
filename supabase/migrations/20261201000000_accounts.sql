-- Pneuma accounts: churches, who belongs to them, and each church's library (setup, slides, songs).
-- Every table is locked down with row-level security: a signed-in person only ever sees the churches they belong to.

create extension if not exists pgcrypto;

-- a church (one paying customer)
create table public.churches (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  -- the secret part of this church's projector link (TVs use it without signing in); rotate it if a link leaks
  display_key text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  plan text not null default 'trial',
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now()
);

-- who can use a church's console
create table public.members (
  church_id uuid not null references public.churches on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'operator' check (role in ('owner', 'admin', 'operator')),
  created_at timestamptz not null default now(),
  primary key (church_id, user_id)
);
create index members_user_id_idx on public.members (user_id);

-- the church's own things: what library/profile.json, slides.json and songs.json hold on a laptop
create table public.libraries (
  church_id uuid primary key references public.churches on delete cascade,
  profile jsonb not null default '{}'::jsonb,
  slides jsonb not null default '[]'::jsonb,
  songs jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.churches enable row level security;
alter table public.members enable row level security;
alter table public.libraries enable row level security;

-- is the signed-in person a member of church c (optionally with one of these roles)?
create function public.is_member(c uuid, roles text[] default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.church_id = c and m.user_id = (select auth.uid()) and (roles is null or m.role = any (roles))
  );
$$;

create policy "members read their churches" on public.churches for select to authenticated using (public.is_member(id));
create policy "owners and admins rename their church" on public.churches for update to authenticated
  using (public.is_member(id, array['owner', 'admin'])) with check (public.is_member(id, array['owner', 'admin']));

create policy "members see who else is in their church" on public.members for select to authenticated using (public.is_member(church_id));

create policy "members read their library" on public.libraries for select to authenticated using (public.is_member(church_id));
create policy "members edit their library" on public.libraries for update to authenticated
  using (public.is_member(church_id)) with check (public.is_member(church_id));

-- a new church: the person creating it becomes its owner, with an empty library
create function public.create_church(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into public.churches (name, created_by) values (left(coalesce(trim(p_name), ''), 120), auth.uid()) returning id into cid;
  insert into public.members (church_id, user_id, role) values (cid, auth.uid(), 'owner');
  insert into public.libraries (church_id, profile) values (cid, jsonb_build_object('name', left(coalesce(trim(p_name), ''), 120)));
  return cid;
end;
$$;

-- a fresh projector link (old TV links stop working)
create function public.rotate_display_key(c uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public.is_member(c, array['owner', 'admin']) then raise exception 'only owners and admins can do this'; end if;
  update public.churches set display_key = encode(extensions.gen_random_bytes(16), 'hex') where id = c returning display_key into k;
  return k;
end;
$$;

revoke execute on function public.is_member(uuid, text[]) from public, anon;
revoke execute on function public.create_church(text) from public, anon;
revoke execute on function public.rotate_display_key(uuid) from public, anon;
grant execute on function public.is_member(uuid, text[]) to authenticated;
grant execute on function public.create_church(text) to authenticated;
grant execute on function public.rotate_display_key(uuid) to authenticated;

-- logos and background pictures: readable by anyone with the link (TVs don't sign in), written only by the
-- church's members, each church in its own folder: media/<church id>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 12582912, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']);

create policy "members upload to their church folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "members remove from their church folder" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.is_member(((storage.foldername(name))[1])::uuid));
