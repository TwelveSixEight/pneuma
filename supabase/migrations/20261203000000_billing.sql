-- Plans, live hours, rooms and payments.
--
-- Live listening (the hosted speech-to-text and AI) is metered. The console holds a "lease" while it listens and
-- checks in every minute; each check-in adds the time since the last one to the church's usage for the month. The
-- Worker only hands out speech tokens and AI answers to a live lease, so the hours are counted here, never in the
-- browser. A lease that stops checking in for 3 minutes is over (background tabs can be slow to check in).
--
-- A room is one listening session running at the same time (main hall + youth church = 2 rooms). Screens are
-- unlimited: any number of TVs can open a room's projector link. The main hall uses churches.display_key; extra rooms
-- (Ministry) each have their own key in public.rooms.
--
-- Plans: free (Chapel), trial (14 days from sign-up), church, ministry. Paid plans run until period_end (+3 days'
-- grace), after which the church is back on Chapel until it renews. Extra hours bought ahead sit in extra_seconds
-- and are used once the month's included hours are gone; they don't expire.

alter table public.churches
  add column period_end timestamptz,                         -- paid plan runs until this moment
  add column billing_cycle text check (billing_cycle in ('monthly', 'yearly')),
  add column pay_method text check (pay_method in ('card', 'momo')),
  add column card_auth text,                                 -- Paystack reusable card authorization (auto-renew)
  add column card_label text,                                -- "Visa •••• 4242", for the billing page
  add column auto_renew boolean not null default true,
  add column billing_email text,
  add column extra_seconds integer not null default 0 check (extra_seconds >= 0);

-- the columns members must never read (the card authorization) are hidden from the API grants below
revoke select on public.churches from authenticated;
grant select (id, name, display_key, plan, created_by, created_at, period_end, billing_cycle, pay_method, card_label,
  auto_renew, billing_email, extra_seconds) on public.churches to authenticated;

-- extra rooms (the main hall is the church itself)
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches on delete cascade,
  name text not null check (length(name) between 1 and 60),
  display_key text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now()
);
create index rooms_church on public.rooms (church_id);
alter table public.rooms enable row level security;
create policy "members see their rooms" on public.rooms for select to authenticated using (public.is_member(church_id));
grant select on public.rooms to authenticated;

-- live listening used per calendar month (UTC)
create table public.usage (
  church_id uuid not null references public.churches on delete cascade,
  month date not null,
  seconds integer not null default 0,
  primary key (church_id, month)
);
alter table public.usage enable row level security;
create policy "members see their usage" on public.usage for select to authenticated using (public.is_member(church_id));
grant select on public.usage to authenticated;

-- listening sessions running now
create table public.leases (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches on delete cascade,
  room text not null,                     -- 'main' or a rooms.id
  user_id uuid not null references auth.users on delete cascade,
  started_at timestamptz not null default now(),
  beat_at timestamptz not null default now()
);
create index leases_church on public.leases (church_id);
alter table public.leases enable row level security;
create policy "members see who is live" on public.leases for select to authenticated using (public.is_member(church_id));
grant select on public.leases to authenticated;

-- every payment started (Paystack reference), paid or not
create table public.payments (
  reference text primary key,
  church_id uuid not null references public.churches on delete cascade,
  kind text not null check (kind in ('plan', 'topup')),
  plan text,
  cycle text,
  hours integer,
  amount integer not null,               -- pesewas
  method text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  paid_at timestamptz,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);
create index payments_church on public.payments (church_id, created_at desc);
alter table public.payments enable row level security;
create policy "owners and admins see payments" on public.payments for select to authenticated
  using (public.is_member(church_id, array['owner', 'admin']));
grant select on public.payments to authenticated;

-- emails already sent (so each reminder goes once)
create table public.notices (
  church_id uuid not null references public.churches on delete cascade,
  kind text not null,
  period text not null,
  sent_at timestamptz not null default now(),
  primary key (church_id, kind, period)
);
alter table public.notices enable row level security;   -- no policies: only the service role touches it

-- new tables come with Supabase's default grants (everything, TRUNCATE included, which skips RLS): members only read
revoke all on public.rooms, public.usage, public.leases, public.payments, public.notices from anon, authenticated;
grant select on public.rooms, public.usage, public.leases to authenticated;
grant select on public.payments to authenticated;

/* ---------------- plan rules ---------------- */

-- the plan in force now: a lapsed paid plan (past period_end + 3 days) or a finished trial counts as free
create function public.effective_plan(c public.churches)
returns text language sql stable set search_path = '' as $$
  select case
    when c.plan in ('church', 'ministry') and c.period_end is not null and c.period_end + interval '3 days' > now() then c.plan
    when c.plan = 'trial' and c.created_at + interval '14 days' > now() then 'trial'
    else 'free'
  end;
$$;

-- included live hours a month, and rooms that can listen at once
create function public.plan_hours(p text) returns integer language sql immutable set search_path = '' as $$
  select case p when 'church' then 15 when 'ministry' then 40 when 'trial' then 6 else 2 end;
$$;
create function public.plan_rooms(p text) returns integer language sql immutable set search_path = '' as $$
  select case p when 'ministry' then 4 else 1 end;
$$;

-- seconds of live listening left now (included this month + extra hours bought)
create function public.seconds_left(c public.churches)
returns integer language sql stable set search_path = '' as $$
  select greatest(0, public.plan_hours(public.effective_plan(c)) * 3600
    - coalesce((select u.seconds from public.usage u where u.church_id = c.id and u.month = date_trunc('month', now())::date), 0))
    + c.extra_seconds;
$$;

/* ---------------- listening leases ---------------- */

create function public.listen_start(c uuid, p_room text default 'main')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ch public.churches; plan text; live int; busy text; lid uuid;
begin
  if not public.is_member(c) then raise exception 'not a member of this church'; end if;
  select * into ch from public.churches where id = c for update;
  plan := public.effective_plan(ch);
  if p_room <> 'main' and not exists (select 1 from public.rooms r where r.id::text = p_room and r.church_id = c) then
    raise exception 'that room no longer exists';
  end if;
  delete from public.leases where church_id = c and (beat_at < now() - interval '180 seconds'
    or (room = p_room and user_id = auth.uid()));          -- a refresh on the same computer takes its room back
  if public.seconds_left(ch) <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_hours', 'plan', plan);
  end if;
  select coalesce(r.name, 'Main hall') into busy from public.leases l left join public.rooms r on r.id::text = l.room
    where l.church_id = c and l.room = p_room limit 1;
  if busy is not null then return jsonb_build_object('ok', false, 'reason', 'room_busy', 'room', busy); end if;
  select count(*) into live from public.leases where church_id = c;
  if live >= public.plan_rooms(plan) then
    return jsonb_build_object('ok', false, 'reason', 'rooms_full', 'rooms', public.plan_rooms(plan), 'plan', plan);
  end if;
  insert into public.leases (church_id, room, user_id) values (c, p_room, auth.uid()) returning id into lid;
  return jsonb_build_object('ok', true, 'lease', lid, 'left', public.seconds_left(ch), 'plan', plan);
end;
$$;

-- count the time since the last check-in (at most 3 minutes, so a sleeping laptop isn't billed for the night)
create function public.listen_beat(l uuid, p_end boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare le public.leases; ch public.churches; secs int; inc int; used int; from_inc int; left_s int;
begin
  select * into le from public.leases where id = l and user_id = auth.uid() for update;
  if le.id is null or le.beat_at < now() - interval '180 seconds' then
    delete from public.leases where id = l;
    return jsonb_build_object('ok', false, 'reason', 'ended');
  end if;
  secs := least(180, greatest(0, extract(epoch from now() - le.beat_at)::int));
  select * into ch from public.churches where id = le.church_id for update;
  inc := public.plan_hours(public.effective_plan(ch)) * 3600;
  insert into public.usage (church_id, month, seconds) values (ch.id, date_trunc('month', now())::date, 0)
    on conflict do nothing;
  select seconds into used from public.usage where church_id = ch.id and month = date_trunc('month', now())::date for update;
  -- the part still inside the month's included hours, then the rest from extra hours
  from_inc := least(secs, greatest(0, inc - used));
  update public.usage set seconds = seconds + secs where church_id = ch.id and month = date_trunc('month', now())::date;
  if secs > from_inc then
    update public.churches set extra_seconds = greatest(0, extra_seconds - (secs - from_inc)) where id = ch.id;
  end if;
  select * into ch from public.churches where id = le.church_id;
  left_s := public.seconds_left(ch);
  if p_end or left_s <= 0 then
    delete from public.leases where id = l;
  else
    update public.leases set beat_at = now() where id = l;
  end if;
  return jsonb_build_object('ok', left_s > 0 or p_end, 'reason', case when left_s <= 0 then 'no_hours' end,
    'left', left_s, 'church', ch.id, 'plan', public.effective_plan(ch), 'included', inc);
end;
$$;

-- is this lease live (the Worker asks before spending speech or AI credit)
create function public.lease_ok(l uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.leases where id = l and user_id = auth.uid() and beat_at > now() - interval '180 seconds');
$$;

/* ---------------- rooms ---------------- */

create function public.add_room(c uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare ch public.churches; rid uuid;
begin
  if not public.is_member(c, array['owner', 'admin']) then raise exception 'only owners and admins can add rooms'; end if;
  select * into ch from public.churches where id = c;
  if (select count(*) from public.rooms where church_id = c) + 1 >= public.plan_rooms(public.effective_plan(ch)) then
    raise exception 'Your plan has no more rooms. Ministry listens in up to 4 rooms at once.';
  end if;
  insert into public.rooms (church_id, name) values (c, left(trim(p_name), 60)) returning id into rid;
  return rid;
end;
$$;

create function public.remove_room(r uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select church_id into c from public.rooms where id = r;
  if c is null or not public.is_member(c, array['owner', 'admin']) then raise exception 'only owners and admins can remove rooms'; end if;
  delete from public.leases where room = r::text;
  delete from public.rooms where id = r;
end;
$$;

create function public.rotate_room_key(r uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare c uuid; k text;
begin
  select church_id into c from public.rooms where id = r;
  if c is null or not public.is_member(c, array['owner', 'admin']) then raise exception 'only owners and admins can do this'; end if;
  update public.rooms set display_key = encode(extensions.gen_random_bytes(16), 'hex') where id = r returning display_key into k;
  return k;
end;
$$;

/* ---------------- what the billing page shows ---------------- */

create function public.billing_status(c uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ch public.churches; plan text;
begin
  if not public.is_member(c) then raise exception 'not a member of this church'; end if;
  select * into ch from public.churches where id = c;
  plan := public.effective_plan(ch);
  return jsonb_build_object(
    'plan', plan, 'chosen', ch.plan, 'period_end', ch.period_end, 'cycle', ch.billing_cycle, 'method', ch.pay_method,
    'card', ch.card_label, 'auto_renew', ch.auto_renew, 'trial_ends', ch.created_at + interval '14 days',
    'included', public.plan_hours(plan) * 3600, 'rooms', public.plan_rooms(plan),
    'used', coalesce((select seconds from public.usage where church_id = c and month = date_trunc('month', now())::date), 0),
    'extra', ch.extra_seconds, 'left', public.seconds_left(ch),
    'live', (select coalesce(jsonb_agg(jsonb_build_object('room', l.room, 'since', l.started_at)), '[]'::jsonb)
             from public.leases l where l.church_id = c and l.beat_at > now() - interval '180 seconds'));
end;
$$;

create function public.set_auto_renew(c uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member(c, array['owner', 'admin']) then raise exception 'only owners and admins can change billing'; end if;
  update public.churches set auto_renew = p_on where id = c;
end;
$$;

/* ---------------- applying a payment (service role only: the Worker, after Paystack confirms it) ---------------- */

create function public.apply_payment(p_ref text, p_card_auth text default null, p_card_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.payments; ch public.churches; base timestamptz;
begin
  select * into p from public.payments where reference = p_ref for update;
  if p.reference is null then raise exception 'unknown payment %', p_ref; end if;
  if p.status = 'paid' then return jsonb_build_object('ok', true, 'already', true, 'church', p.church_id); end if;
  update public.payments set status = 'paid', paid_at = now() where reference = p_ref;
  select * into ch from public.churches where id = p.church_id for update;
  if p.kind = 'plan' then
    -- renewing early or within the grace days keeps the renewal date; a lapsed or changed plan starts from today
    base := case when ch.plan = p.plan and ch.period_end > now() - interval '3 days' then ch.period_end else now() end;
    update public.churches set plan = p.plan, billing_cycle = p.cycle, pay_method = p.method,
      period_end = base + case when p.cycle = 'yearly' then interval '1 year' else interval '1 month' end,
      card_auth = case when p.method = 'card' and p_card_auth is not null then p_card_auth else card_auth end,
      card_label = case when p.method = 'card' and p_card_auth is not null then p_card_label else card_label end
      where id = ch.id;
  else
    update public.churches set extra_seconds = extra_seconds + p.hours * 3600,
      card_auth = coalesce(p_card_auth, card_auth), card_label = coalesce(p_card_label, card_label)
      where id = ch.id;
  end if;
  return jsonb_build_object('ok', true, 'church', p.church_id, 'kind', p.kind);
end;
$$;

-- owners' and admins' email addresses, for reminders (service role only)
create function public.billing_contacts(c uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select array_agg(distinct e) from (
    select ch.billing_email e from public.churches ch where ch.id = c and ch.billing_email is not null
    union select u.email from public.members m join auth.users u on u.id = m.user_id
      where m.church_id = c and m.role in ('owner', 'admin') and u.email is not null
  ) x;
$$;

revoke execute on function public.effective_plan(public.churches), public.seconds_left(public.churches),
  public.plan_hours(text), public.plan_rooms(text) from public, anon;
revoke execute on function public.listen_start(uuid, text), public.listen_beat(uuid, boolean), public.lease_ok(uuid),
  public.add_room(uuid, text), public.remove_room(uuid), public.rotate_room_key(uuid), public.billing_status(uuid),
  public.set_auto_renew(uuid, boolean) from public, anon;
revoke execute on function public.apply_payment(text, text, text), public.billing_contacts(uuid) from public, anon, authenticated;
grant execute on function public.listen_start(uuid, text), public.listen_beat(uuid, boolean), public.lease_ok(uuid),
  public.add_room(uuid, text), public.remove_room(uuid), public.rotate_room_key(uuid), public.billing_status(uuid),
  public.set_auto_renew(uuid, boolean) to authenticated;
grant execute on function public.apply_payment(text, text, text), public.billing_contacts(uuid) to service_role;
grant execute on function public.effective_plan(public.churches), public.seconds_left(public.churches),
  public.plan_hours(text), public.plan_rooms(text) to authenticated, service_role;
