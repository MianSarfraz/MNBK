-- Vendors, in more detail:
-- 1) Truck fare (kiraya) on each purchase. Either the agent puts it on their bill (we owe it to them), or we pay the
--    driver ourselves — then it is one money-book row (transactions, category 'truck_fare', linked by purchase_id),
--    kept in step with the purchase automatically.
-- 2) Bricks sold to a vendor are an ordinary sale to them and come off what we owe that vendor.
-- Owed to a vendor = opening + material + fare on their bill − payments − bricks sold to them.

alter table public.purchases add column if not exists fare bigint not null default 0;
alter table public.purchases add column if not exists fare_by text not null default 'agent';
alter table public.purchases add column if not exists fare_handler uuid;
alter table public.purchases add column if not exists fare_method public.pay_method not null default 'cash';
do $c$ begin alter table public.purchases add constraint purchases_fare_valid check (fare >= 0 and fare_by in ('agent', 'us'));
exception when duplicate_object then null; end $c$;

alter table public.transactions add column if not exists purchase_id uuid references public.purchases(id);
create index if not exists txn_purchase_idx on public.transactions (purchase_id) where deleted_at is null;

-- Fare we pay ourselves = one expense row per purchase (created, updated or removed with the purchase).
create or replace function public.sync_purchase_fare()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rid uuid;
  cat uuid;
begin
  select id into rid from public.transactions where purchase_id = new.id and category = 'truck_fare' and deleted_at is null limit 1;
  if new.deleted_at is null and new.fare_by = 'us' and new.fare > 0 then
    if rid is null then
      select id into cat from public.expense_categories where deleted_at is null and name_en ilike '%transport%' order by sort_order limit 1;
      insert into public.transactions (entry_date, purchase_id, kind, direction, amount, method, handler_user_id, category, expense_category_id, note, created_by)
      values (new.entry_date, new.id, 'expense', 'out', new.fare, new.fare_method, coalesce(new.fare_handler, auth.uid(), new.created_by),
              'truck_fare', cat, 'Truck fare' || coalesce(' — ' || new.truck_no, ''), coalesce(auth.uid(), new.created_by));
    else
      update public.transactions
      set amount = new.fare, entry_date = new.entry_date, method = new.fare_method,
          handler_user_id = coalesce(new.fare_handler, handler_user_id), note = 'Truck fare' || coalesce(' — ' || new.truck_no, '')
      where id = rid;
    end if;
  elsif rid is not null then
    update public.transactions set deleted_at = now() where id = rid;
  end if;
  return null;
end;
$$;
drop trigger if exists sync_purchase_fare on public.purchases;
create trigger sync_purchase_fare after insert or update on public.purchases for each row execute function public.sync_purchase_fare();

-- Sales can be made to vendors too (bricks sold to an agent, set off against what we owe them).
create or replace function public.validate_sale()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select kind from public.parties where id = new.customer_id) not in ('customer', 'vendor') then
    raise exception 'Sale must be to a customer or a vendor';
  end if;
  return new;
end;
$$;

-- Vendor accounts, with fare and brick sales. Mirrors supplierAccount() in src/lib/kiln-math.ts.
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

GRANT SELECT ON public.supplier_accounts TO authenticated, service_role;
