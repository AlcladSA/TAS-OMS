-- GRN: vendor invoice file and the actual rate received. Run once in the Supabase SQL Editor; safe to run again.
-- Before it runs, GRNs still save as before: no invoice file, and every line at its PO rate.

-- Vendor invoice file (uploaded with New GRN, stored in Google Drive → "Vendor Invoices").
alter table grns add column if not exists invoice_path text;

-- Rate actually charged per GRN line, in the PO's currency (the PO rate unless changed at receipt).
alter table grn_items add column if not exists rate numeric check (rate >= 0);

-- Same as migrate-015, plus the line rate: p_lines [{ po_item, qty, rate? }] (rate left out = the PO rate).
create or replace function create_grn(p_head jsonb, p_lines jsonb) returns text language plpgsql as $$
declare
  v_po purchase_orders;
  v_id bigint;
  v_no text;
  v_bad int;
begin
  select * into v_po from purchase_orders where id = (p_head->>'po')::bigint for update;
  if v_po.status is distinct from 'APPROVED' then raise exception 'Only an approved, open PO can be received.'; end if;
  perform 1 from stores where id = (p_head->>'store')::bigint and plant_code = v_po.plant_code;
  if not found then raise exception 'Pick a store of plant %.', v_po.plant_code; end if;
  select count(*) into v_bad
    from jsonb_array_elements(p_lines) l
    left join po_items i on i.id = (l->>'po_item')::bigint and i.po_id = v_po.id
   where i.id is null or (l->>'qty')::numeric <= 0 or i.received_qty + (l->>'qty')::numeric > i.qty * 1.02;
  if v_bad > 0 then raise exception 'A received quantity is more than 2%% over what is pending on the PO - refresh and try again.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where (l->>'rate')::numeric < 0) then
    raise exception 'A rate can''t be below 0.';
  end if;
  insert into grns (grn_date, po_id, store_id, invoice_no, notes, by_name)
  values ((p_head->>'date')::date, v_po.id, (p_head->>'store')::bigint, nullif(p_head->>'invoice_no', ''), nullif(p_head->>'notes', ''), p_head->>'by')
  returning id, grn_no into v_id, v_no;
  insert into grn_items (grn_id, po_item_id, material_id, qty, rate)
  select v_id, i.id, i.material_id, (l->>'qty')::numeric, coalesce((l->>'rate')::numeric, i.rate)
    from jsonb_array_elements(p_lines) l join po_items i on i.id = (l->>'po_item')::bigint;
  update po_items i set received_qty = i.received_qty + (l->>'qty')::numeric
    from jsonb_array_elements(p_lines) l where i.id = (l->>'po_item')::bigint;
  return v_no;
end $$;
revoke execute on function create_grn(jsonb, jsonb) from public, anon, authenticated;

-- Lines received before this ran were at the PO rate.
update grn_items g set rate = i.rate from po_items i where i.id = g.po_item_id and g.rate is null;
