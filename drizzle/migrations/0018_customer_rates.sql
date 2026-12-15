-- Customer-specific rates: each customer can have their own rate per brick type (per 1000) or roray item (per load).
-- New sales for that customer start from it; changing the rate on a sale or in the customer's ledger updates it.
-- Additive only: nothing existing is changed. Every change is kept in the audit log.

create table if not exists public.customer_rates (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id),
  quality_id uuid not null references public.qualities(id),
  rate bigint check (rate is null or rate > 0),
  created_by uuid not null default auth.uid(),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (party_id, quality_id)
);

drop trigger if exists touch_customer_rates on public.customer_rates;
create trigger touch_customer_rates before update on public.customer_rates for each row execute function public.touch_row();
drop trigger if exists audit_customer_rates on public.customer_rates;
create trigger audit_customer_rates after insert or update or delete on public.customer_rates for each row execute function public.audit_row();

GRANT SELECT, INSERT, UPDATE ON public.customer_rates TO authenticated;
GRANT ALL ON public.customer_rates TO service_role;
ALTER TABLE public.customer_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owners read customer rates" ON public.customer_rates;
CREATE POLICY "owners read customer rates" ON public.customer_rates FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'owner'));
DROP POLICY IF EXISTS "owners write customer rates" ON public.customer_rates;
CREATE POLICY "owners write customer rates" ON public.customer_rates FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'owner'));
DROP POLICY IF EXISTS "owners update customer rates" ON public.customer_rates;
CREATE POLICY "owners update customer rates" ON public.customer_rates FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'owner'));

-- One-time: start each customer's rate list from the rate on their most recent sale of each type.
do $cr$ begin
  if exists (select 1 from public.setup_steps where name = 'customer_rates_from_sales') then return; end if;
  insert into public.customer_rates (party_id, quality_id, rate, created_by)
  select distinct on (s.customer_id, si.quality_id) s.customer_id, si.quality_id, si.rate_per_1000, coalesce(auth.uid(), s.created_by)
  from public.sale_items si
  join public.sales s on s.id = si.sale_id and s.deleted_at is null
  where si.deleted_at is null and si.rate_per_1000 > 0
  order by s.customer_id, si.quality_id, s.entry_date desc, s.invoice_no desc
  on conflict (party_id, quality_id) do nothing;
  insert into public.setup_steps (name) values ('customer_rates_from_sales');
end $cr$;
