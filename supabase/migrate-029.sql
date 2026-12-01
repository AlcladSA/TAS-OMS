-- Purchase orders in any currency, with tax per line. Run once in the Supabase SQL Editor; safe to run again.
--
-- currency: the PO's ISO code (SAR, USD, CNY…); rates and amounts are in it. fx_rate: SAR for 1 unit of it (1 for SAR),
-- so any PO can be shown in SAR too. tax_pct: each line's tax (VAT) in percent, on top of qty × rate.

alter table purchase_orders add column if not exists currency text not null default 'SAR';
alter table purchase_orders add column if not exists fx_rate numeric not null default 1;
alter table po_items add column if not exists tax_pct numeric not null default 0;

alter table purchase_orders drop constraint if exists purchase_orders_currency_check;
alter table purchase_orders add constraint purchase_orders_currency_check check (currency ~ '^[A-Z]{3}$');
alter table purchase_orders drop constraint if exists purchase_orders_fx_rate_check;
alter table purchase_orders add constraint purchase_orders_fx_rate_check check (fx_rate > 0 and (currency <> 'SAR' or fx_rate = 1));
alter table po_items drop constraint if exists po_items_tax_pct_check;
alter table po_items add constraint po_items_tax_pct_check check (tax_pct >= 0 and tax_pct <= 100);

-- p_head: { date, plant, vendor, notes, by, currency, fx }; p_lines: [{ material, qty, rate, tax }]
create or replace function create_po(p_head jsonb, p_lines jsonb) returns text language plpgsql as $$
declare
  v_id bigint;
  v_no text;
  v_cur text := upper(coalesce(nullif(p_head->>'currency', ''), 'SAR'));
begin
  insert into purchase_orders (po_date, plant_code, vendor_id, vendor_name, notes, created_by, currency, fx_rate)
  select (p_head->>'date')::date, p_head->>'plant', v.id, v.name, nullif(p_head->>'notes', ''), p_head->>'by',
         v_cur, case when v_cur = 'SAR' then 1 else (p_head->>'fx')::numeric end
    from vendors v where v.id = (p_head->>'vendor')::bigint
  returning id, po_no into v_id, v_no;
  if v_id is null then raise exception 'Pick a vendor.'; end if;
  insert into po_items (po_id, line_no, material_id, qty, rate, tax_pct)
  select v_id, n, (l->>'material')::bigint, (l->>'qty')::numeric, coalesce((l->>'rate')::numeric, 0), coalesce((l->>'tax')::numeric, 0)
    from jsonb_array_elements(p_lines) with ordinality as t (l, n);
  return v_no;
end $$;
revoke execute on function create_po(jsonb, jsonb) from public, anon, authenticated;
