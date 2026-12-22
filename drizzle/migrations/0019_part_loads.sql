-- Roray (sold by the trolley / rehra load) can be sold in part loads: 0.5 = half a load, 1.5, 2.25 …
-- sale_items.quantity becomes a number with up to two decimals. Brick types still take whole bricks only
-- (checked below), so stock and every brick count stay exactly as they were. Existing sales are unchanged.
-- Amount of a roray line = loads × rate per load, rounded half-up to the rupee. Mirrors lineAmount() in kiln-math.ts.

-- Views that read the quantity are rebuilt below with the new column type.
drop view if exists public.sale_lines cascade;
drop view if exists public.sale_totals cascade;
drop view if exists public.finished_stock cascade;

do $q$ begin
  if (select data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'sale_items' and column_name = 'quantity') = 'bigint' then
    alter table public.sale_items alter column quantity type numeric(14, 2);
  end if;
end $q$;

create or replace function public.line_amount(_qty numeric, _rate bigint, _unit text)
returns bigint language sql immutable as $$
  select case when _unit = 'load' then floor(_qty * _rate + 0.5) else floor((_qty * _rate + 500) / 1000) end::bigint
$$;

-- Brick types are counted in whole bricks; only roray (per load) may have decimals.
create or replace function public.check_sale_quantity()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.quantity <> trunc(new.quantity) and coalesce((select unit from public.qualities where id = new.quality_id), 'thousand') <> 'load' then
    raise exception 'Bricks must be a whole number (only roray loads can be 0.5, 1.5 …)';
  end if;
  return new;
end;
$$;
create trigger check_sale_quantity before insert or update on public.sale_items for each row execute function public.check_sale_quantity();

create or replace function public.create_sale(
  _entry_date date, _customer_id uuid, _vehicle_no text, _driver_name text, _discount bigint, _delivery bigint,
  _note text, _items jsonb, _paid bigint, _method public.pay_method, _handler uuid
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  sid uuid;
  it jsonb;
  gross bigint := 0;
  u text;
begin
  if _items is null or jsonb_array_length(_items) = 0 then raise exception 'Invoice needs at least one line'; end if;
  insert into public.sales (entry_date, customer_id, vehicle_no, driver_name, discount, delivery_charges, note, created_by)
  values (_entry_date, _customer_id, nullif(btrim(_vehicle_no), ''), nullif(btrim(_driver_name), ''),
          coalesce(_discount, 0), coalesce(_delivery, 0), nullif(btrim(_note), ''), auth.uid())
  returning id into sid;
  for it in select * from jsonb_array_elements(_items) loop
    insert into public.sale_items (sale_id, quality_id, quantity, rate_per_1000, created_by)
    values (sid, (it ->> 'quality_id')::uuid, (it ->> 'quantity')::numeric, coalesce((it ->> 'rate_per_1000')::bigint, 0), auth.uid());
    select unit into u from public.qualities where id = (it ->> 'quality_id')::uuid;
    gross := gross + public.line_amount((it ->> 'quantity')::numeric, coalesce((it ->> 'rate_per_1000')::bigint, 0), u);
  end loop;
  -- A discount is only checked against priced lines; lines without a rate yet don't block saving.
  if gross > 0 and gross - coalesce(_discount, 0) + coalesce(_delivery, 0) < 0 then raise exception 'Discount is larger than the invoice'; end if;
  if coalesce(_paid, 0) > 0 then
    if _handler is null then raise exception 'Choose who received the money'; end if;
    insert into public.transactions (entry_date, party_id, sale_id, kind, direction, amount, method, handler_user_id, category, created_by)
    values (_entry_date, _customer_id, sid, 'sale_receipt', 'in', _paid, coalesce(_method, 'cash'), _handler, 'sale', auth.uid());
  end if;
  return sid;
end;
$$;

create or replace view public.sale_lines
with (security_invoker = true) as
select si.id as item_id, s.id as sale_id, s.invoice_no, s.entry_date, s.customer_id, s.vehicle_no, s.driver_name, s.note,
       si.quality_id, si.quantity, si.rate_per_1000, public.line_amount(si.quantity, si.rate_per_1000, q.unit) as amount, s.season_id,
       q.unit, s.buyer_name
from public.sale_items si
join public.sales s on s.id = si.sale_id and s.deleted_at is null
join public.qualities q on q.id = si.quality_id
where si.deleted_at is null;

create or replace view public.sale_totals
with (security_invoker = true) as
select s.id as sale_id, s.invoice_no, s.customer_id, s.entry_date, s.season_id,
       coalesce(sum(public.line_amount(si.quantity, si.rate_per_1000, q.unit)), 0)::bigint as gross,
       coalesce(sum(si.quantity) filter (where q.unit = 'thousand'), 0)::bigint as bricks,
       s.discount, s.delivery_charges,
       (coalesce(sum(public.line_amount(si.quantity, si.rate_per_1000, q.unit)), 0) - s.discount + s.delivery_charges)::bigint as total,
       coalesce(sum(si.quantity) filter (where q.unit = 'load'), 0)::numeric(14,2) as loads
from public.sales s
left join public.sale_items si on si.sale_id = s.id and si.deleted_at is null
left join public.qualities q on q.id = si.quality_id
where s.deleted_at is null
group by s.id;

create view public.party_ledger
with (security_invoker = true) as
select p.id as party_id,
       p.kind as party_kind,
       p.opening_balance,
       coalesce(e.earnings, 0)::bigint as earnings,
       coalesce(st.sales, 0)::bigint as sales,
       coalesce(t.kharcha, 0)::bigint as kharcha,
       coalesce(t.payments_out, 0)::bigint as payments_out,
       coalesce(t.payments_in, 0)::bigint as payments_in,
       coalesce(t.deductions, 0)::bigint as deductions,
       coalesce(t.credits, 0)::bigint as credits,
       (p.opening_balance
         + coalesce(e.earnings, 0)
         - coalesce(st.sales, 0)
         - coalesce(t.payments_out, 0)
         + coalesce(t.payments_in, 0)
         - coalesce(t.deductions, 0)
         + coalesce(t.credits, 0))::bigint as balance
from public.parties p
left join public.party_earnings e on e.party_id = p.id
left join (select customer_id, sum(total) as sales from public.sale_totals group by customer_id) st on st.customer_id = p.id
left join (
  select party_id,
         sum(case when kind = 'kharcha' and direction = 'out' then amount else 0 end) as kharcha,
         sum(case when kind in ('kharcha', 'salary', 'worker_payment_us', 'worker_payment_them', 'sale_receipt') and direction = 'out' then amount else 0 end) as payments_out,
         sum(case when kind in ('kharcha', 'salary', 'worker_payment_us', 'worker_payment_them', 'sale_receipt') and direction = 'in' then amount else 0 end) as payments_in,
         sum(case when kind = 'adjustment' and direction = 'in' then amount else 0 end) as deductions,
         sum(case when kind = 'adjustment' and direction = 'out' then amount else 0 end) as credits
  from public.transactions
  where deleted_at is null and party_id is not null
  group by party_id
) t on t.party_id = p.id
where p.deleted_at is null;

create view public.finished_stock
with (security_invoker = true) as
select q.id as quality_id, q.name_en, q.name_ur, q.category, q.sort_order, q.is_active,
       coalesce(op.n, 0)::bigint as opening,
       coalesce(pr.n, 0)::bigint as produced,
       coalesce(so.n, 0)::bigint as sold,
       coalesce(ad.n, 0)::bigint as adjusted,
       (coalesce(op.n, 0) + coalesce(pr.n, 0) - coalesce(so.n, 0) + coalesce(ad.n, 0))::bigint as balance
from public.qualities q
left join (select quality_id, sum(delta) n from public.stock_adjustments where stock = 'finished' and is_opening and deleted_at is null group by quality_id) op on op.quality_id = q.id
left join (select quality_id, sum(delta) n from public.stock_adjustments where stock = 'finished' and not is_opening and deleted_at is null group by quality_id) ad on ad.quality_id = q.id
left join (select quality_id, sum(count) n from public.kiln_entries where stage = 'nakasi' and deleted_at is null group by quality_id) pr on pr.quality_id = q.id
left join (
  select case when sq.kind = 'nakasi' then sq.id else sq.stock_quality_id end as qid, sum(si.quantity) n
  from public.sale_items si
  join public.sales s on s.id = si.sale_id and s.deleted_at is null
  join public.qualities sq on sq.id = si.quality_id
  where si.deleted_at is null
  group by 1
) so on so.qid = q.id
where q.deleted_at is null and q.kind = 'nakasi';

create or replace view public.customer_accounts
with (security_invoker = true) as
select p.id as party_id, p.ref_no, p.name, p.phone, p.address, p.notes, p.is_cash, p.is_active,
       (-p.opening_balance)::bigint as opening_due,
       coalesce(st.bricks, 0)::bigint as bricks,
       coalesce(st.total, 0)::bigint as purchases,
       coalesce(st.n, 0)::bigint as sales_count,
       (coalesce(l.payments_in, 0) - coalesce(l.payments_out, 0))::bigint as payments,
       (coalesce(l.deductions, 0) - coalesce(l.credits, 0))::bigint as adjustments,
       (-coalesce(l.balance, -p.opening_balance))::bigint as outstanding,
       st.last_sale,
       p.is_favourite
from public.parties p
left join public.party_ledger l on l.party_id = p.id
left join (select customer_id, sum(bricks) bricks, sum(total) total, count(*) n, max(entry_date) last_sale from public.sale_totals group by customer_id) st on st.customer_id = p.id
where p.deleted_at is null and p.kind = 'customer';

create or replace view public.supplier_accounts
with (security_invoker = true) as
select p.id as party_id, p.ref_no, p.name, p.phone, p.notes, p.is_active,
       p.opening_balance::bigint as opening,
       coalesce(pu.total, 0)::bigint as purchases,
       coalesce(pu.coal, 0)::bigint as coal,
       coalesce(pu.wood, 0)::bigint as wood,
       coalesce(pu.boora, 0)::bigint as boora,
       coalesce(pu.other, 0)::bigint as other,
       coalesce(pu.n, 0)::bigint as purchase_count,
       coalesce(pu.trucks, 0)::bigint as coal_trucks,
       coalesce(pa.paid, 0)::bigint as payments,
       (p.opening_balance + coalesce(pu.total, 0) + coalesce(pu.fare_bill, 0) - coalesce(pa.paid, 0) - coalesce(st.sold, 0))::bigint as balance,
       pu.last_purchase, pa.last_payment,
       coalesce(pu.fare_bill, 0)::bigint as fare_on_bill,
       coalesce(pu.fare_us, 0)::bigint as fare_by_us,
       coalesce(st.sold, 0)::bigint as bricks_sold,
       coalesce(st.bricks, 0)::bigint as bricks_sold_qty,
       p.address
from public.parties p
left join (
  select supplier_id, sum(amount) total, count(*) n, max(entry_date) last_purchase,
         sum(amount) filter (where material = 'coal') coal, sum(amount) filter (where material = 'wood') wood,
         sum(amount) filter (where material = 'boora') boora, sum(amount) filter (where material = 'other') other,
         count(*) filter (where material = 'coal') trucks,
         sum(fare) filter (where fare_by = 'agent') fare_bill, sum(fare) filter (where fare_by = 'us') fare_us
  from public.purchases where deleted_at is null group by supplier_id
) pu on pu.supplier_id = p.id
left join (
  select party_id, sum(case when direction = 'out' then amount else -amount end) paid, max(entry_date) last_payment
  from public.transactions where deleted_at is null and kind <> 'adjustment' group by party_id
) pa on pa.party_id = p.id
left join (select customer_id, sum(total) sold, sum(bricks) bricks from public.sale_totals group by customer_id) st on st.customer_id = p.id
where p.deleted_at is null and p.kind = 'vendor';

GRANT SELECT ON public.sale_lines, public.sale_totals, public.party_ledger, public.finished_stock, public.customer_accounts, public.supplier_accounts TO authenticated, service_role;
