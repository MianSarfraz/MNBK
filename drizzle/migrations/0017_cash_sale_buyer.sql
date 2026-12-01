-- "Nakad Bikri" is now called "Cash Sale", and each cash sale can carry the buyer's name for reference,
-- shown as "Cash Sale (Ali)". The buyer's name is only a label on the sale; the money stays on the Cash Sale account.

do $r$ begin
  if exists (select 1 from public.setup_steps where name = 'rename_cash_sale') then return; end if;
  if not exists (select 1 from public.parties where kind = 'customer' and deleted_at is null and lower(btrim(name)) = 'cash sale') then
    update public.parties set name = 'Cash Sale' where is_cash and deleted_at is null and lower(btrim(name)) = 'nakad bikri';
  end if;
  insert into public.setup_steps (name) values ('rename_cash_sale');
end $r$;

alter table public.sales add column if not exists buyer_name text;

-- One row per brick line sold, now with the buyer's name for cash sales.
create or replace view public.sale_lines
with (security_invoker = true) as
select si.id as item_id, s.id as sale_id, s.invoice_no, s.entry_date, s.customer_id, s.vehicle_no, s.driver_name, s.note,
       si.quality_id, si.quantity, si.rate_per_1000, public.line_amount(si.quantity, si.rate_per_1000, q.unit) as amount, s.season_id,
       q.unit, s.buyer_name
from public.sale_items si
join public.sales s on s.id = si.sale_id and s.deleted_at is null
join public.qualities q on q.id = si.quality_id
where si.deleted_at is null;

GRANT SELECT ON public.sale_lines TO authenticated, service_role;

-- The cash customer can't be removed, switched off or turned into a credit customer.
create or replace function public.protect_cash_customer()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.is_cash and (new.deleted_at is not null or not new.is_active or not new.is_cash) then
    raise exception 'Cash Sale is permanent and cannot be removed';
  end if;
  return new;
end;
$$;
