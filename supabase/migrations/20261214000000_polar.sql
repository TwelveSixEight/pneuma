-- Payments move from Paystack (cedis, Ghana) to Polar (US dollars, worldwide; Polar is the merchant of record, so it
-- handles card payments, taxes, receipts and renewals in every country).
--
-- A church is one Polar customer (its external id is the church id). A paid plan is a Polar subscription: Polar
-- charges it every month or year, and the Worker copies the subscription's state onto the church (plan, cycle,
-- period_end, auto_renew) each time Polar reports a change. Extra hours are one-time Polar orders, applied once
-- through apply_payment, as before. No payment had been taken through Paystack, so nothing is converted.

alter table public.churches
  add column polar_customer_id text,
  add column polar_subscription_id text;            -- the subscription whose state the church carries

-- amounts are now in the smallest unit of `currency` (cents for usd); older rows would have been pesewas
alter table public.payments add column currency text not null default 'usd';
comment on column public.payments.amount is 'smallest unit of currency (cents for usd)';
comment on column public.churches.card_auth is 'Paystack card authorization (no longer used: Polar keeps the card)';

-- the billing page also needs to know whether Polar's customer portal (cancel, change card, invoices) is there
create or replace function public.billing_status(c uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ch public.churches; plan text;
begin
  if not public.is_member(c) then raise exception 'not a member of this church'; end if;
  select * into ch from public.churches where id = c;
  plan := public.effective_plan(ch);
  return jsonb_build_object(
    'plan', plan, 'chosen', ch.plan, 'period_end', ch.period_end, 'cycle', ch.billing_cycle, 'method', ch.pay_method,
    'card', ch.card_label, 'auto_renew', ch.auto_renew, 'trial_ends', ch.created_at + interval '14 days',
    'subscribed', ch.polar_subscription_id is not null, 'customer', ch.polar_customer_id is not null,
    'included', public.plan_hours(plan) * 3600, 'rooms', public.plan_rooms(plan),
    'used', coalesce((select seconds from public.usage where church_id = c and month = date_trunc('month', now())::date), 0),
    'extra', ch.extra_seconds, 'left', public.seconds_left(ch),
    'live', (select coalesce(jsonb_agg(jsonb_build_object('room', l.room, 'since', l.started_at)), '[]'::jsonb)
             from public.leases l where l.church_id = c and l.beat_at > now() - interval '180 seconds'));
end;
$$;
