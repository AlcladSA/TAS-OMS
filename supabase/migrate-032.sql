-- Batch-wise raw-material stock, phase 1. Run once in the Supabase SQL Editor, after migrate-031; safe to run again.
--
-- Every stock move now carries a batch_no; stock = store + material + batch.
--  * What is in stock today becomes the batch 'OPENING' of its store + material (totals don't change).
--  * GRN QC puts each assigned batch into stock under the batch number typed at QC (qc_grn_batches below).
--  * One rule on stock_moves (stock_move_batch) makes every other flow batch-aware without changing it:
--      - stock going out with no batch is taken from the oldest batches first (FIFO, by first receipt);
--      - an issue to a line carries the same batches into the line store;
--      - anything else coming in with no batch (opening, adjustment found, regrind / strip output, rejects, offcuts)
--        becomes a batch named after its document no (OPENING for opening stock).
--    A move that names its batch is left as it is (later phases let the store pick batches on issue / DPR).
-- batch_stock (view): what is left per store + material + batch, oldest first.

alter table stock_moves add column if not exists batch_no text;
update stock_moves set batch_no = 'OPENING' where batch_no is null;
create index if not exists stock_moves_batch on stock_moves (store_id, material_id, batch_no);

-- Oldest batches first with stock left in a store, and how much of p_need each one gives. Anything not covered
-- stays on the last batch (or OPENING), so check_stock still reports the shortage.
create or replace function batch_fifo(p_store bigint, p_material bigint, p_need numeric)
returns table (batch_no text, take numeric) language plpgsql as $$
declare
  r record;
  v_left numeric := p_need;
  v_last text := 'OPENING';
begin
  for r in
    select m.batch_no b, sum(m.qty) bal
      from stock_moves m
     where m.store_id = p_store and m.material_id = p_material and m.batch_no is not null
     group by m.batch_no
    having sum(m.qty) > 0
     order by min(m.id)
  loop
    exit when v_left <= 0;
    batch_no := r.b; take := least(r.bal, v_left); v_left := v_left - take; v_last := r.b;
    return next;
  end loop;
  if v_left > 0 then batch_no := v_last; take := v_left; return next; end if;
end $$;

create or replace function stock_move_batch() returns trigger language plpgsql as $$
declare
  r record;
  v_from bigint;
  v_first boolean := true;
  v_sign int := sign(new.qty);
begin
  if new.batch_no is not null then return new; end if;

  -- An issue is two moves (out of one store, into another). Whichever side comes second copies the first's batches.
  -- ponytail: matched on doc no + material in this transaction; one material twice on one issue would be copied twice.
  if new.ref_type = 'ISSUE' and exists (
       select 1 from stock_moves m where m.ref_type = 'ISSUE' and m.ref_no = new.ref_no and m.material_id = new.material_id
          and m.store_id <> new.store_id and sign(m.qty) = -v_sign and m.created_at = now()) then
    for r in select m.batch_no b, -m.qty q from stock_moves m
              where m.ref_type = 'ISSUE' and m.ref_no = new.ref_no and m.material_id = new.material_id
                and m.store_id <> new.store_id and sign(m.qty) = -v_sign and m.created_at = now() order by m.id loop
      if v_first then new.batch_no := r.b; new.qty := r.q; v_first := false;
      else
        insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name, batch_no)
        values (new.move_date, new.store_id, new.material_id, r.q, new.ref_type, new.ref_no, new.note, new.by_name, r.b);
      end if;
    end loop;
    return new;
  end if;

  -- Going out, or an issue arriving before its out side: oldest batches of the store it comes from.
  if new.qty < 0 then v_from := new.store_id;
  elsif new.ref_type = 'ISSUE' then select t.from_store_id into v_from from transfers t where t.doc_no = new.ref_no;
  end if;
  if v_from is not null then
    for r in select f.batch_no b, f.take q from batch_fifo(v_from, new.material_id, abs(new.qty)) f loop
      if v_first then new.batch_no := r.b; new.qty := v_sign * r.q; v_first := false;
      else
        insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name, batch_no)
        values (new.move_date, new.store_id, new.material_id, v_sign * r.q, new.ref_type, new.ref_no, new.note, new.by_name, r.b);
      end if;
    end loop;
    return new;
  end if;

  new.batch_no := case when new.ref_type = 'OPENING' then 'OPENING' else coalesce(new.ref_no, new.ref_type) end;
  return new;
end $$;

drop trigger if exists stock_move_batch on stock_moves;
create trigger stock_move_batch before insert on stock_moves for each row execute function stock_move_batch();

create or replace view batch_stock with (security_invoker = true) as
select store_id, material_id, batch_no, sum(qty) as qty, min(move_date) as first_date, min(id) as first_id
  from stock_moves
 group by store_id, material_id, batch_no
having round(sum(qty), 3) <> 0;

-- GRN QC with typed batch numbers. p_lines: [{ id (grn item), batches: [{ batch_no, supplier_batch, qty, rejected,
-- reason, results }] }]. batch_no is what the store calls it: a new one, or one received before (same material adds
-- to it); left blank it becomes B-<GRN no>-NN. Accepted quantity goes into stock per batch.
create or replace function qc_grn_batches(p_grn bigint, p_lines jsonb, p_by text) returns text language plpgsql as $$
declare
  v_g grns;
  v_bad text;
  v_seq int := 0;
  v_no text;
  v_mat bigint;
  l jsonb;
  b jsonb;
begin
  select * into v_g from grns where id = p_grn for update;
  if v_g.status is distinct from 'QC_PENDING' then raise exception 'This GRN has already been through QC.'; end if;
  select m.name into v_bad
    from grn_items i join materials m on m.id = i.material_id
    left join jsonb_array_elements(p_lines) x on (x->>'id')::bigint = i.id
   where i.grn_id = p_grn
     and abs(i.qty - coalesce((select sum((y->>'qty')::numeric) from jsonb_array_elements(x->'batches') y), 0)) > 0.0005
   limit 1;
  if v_bad is not null then raise exception 'The batch quantities of % must add up to what was received.', v_bad; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x, jsonb_array_elements(x->'batches') y
              where coalesce((y->>'rejected')::numeric, 0) < 0 or coalesce((y->>'rejected')::numeric, 0) > (y->>'qty')::numeric) then
    raise exception 'Rejected quantity must be between 0 and the batch quantity.';
  end if;

  for l in select value from jsonb_array_elements(p_lines) order by (value->>'id')::bigint loop
    select material_id into v_mat from grn_items where id = (l->>'id')::bigint and grn_id = p_grn;
    if v_mat is null then raise exception 'A line of this GRN is missing.'; end if;
    for b in select value from jsonb_array_elements(l->'batches') loop
      v_no := upper(nullif(trim(b->>'batch_no'), ''));
      if v_no is null then
        v_seq := v_seq + 1;
        v_no := 'B' || substr(v_g.grn_no, 4) || '-' || lpad(v_seq::text, 2, '0');
      end if;
      insert into grn_batches (grn_item_id, batch_no, supplier_batch, qty, rejected_qty, reason, results)
      values ((l->>'id')::bigint, v_no, nullif(b->>'supplier_batch', ''), (b->>'qty')::numeric,
              coalesce((b->>'rejected')::numeric, 0), nullif(b->>'reason', ''), coalesce(b->'results', '{}'));
      if (b->>'qty')::numeric - coalesce((b->>'rejected')::numeric, 0) > 0 then
        insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
        values (v_g.grn_date, v_g.store_id, v_mat, (b->>'qty')::numeric - coalesce((b->>'rejected')::numeric, 0), 'GRN', v_g.grn_no, p_by, v_no);
      end if;
    end loop;
  end loop;

  -- The rest is qc_grn (migrate-015) without its stock insert: line totals, rejected back on the PO, GRN done.
  update grn_items i
     set rejected_qty = x.rej, accepted_qty = i.qty - x.rej, qc_remarks = x.rem
    from (select (z->>'id')::bigint id,
                 (select coalesce(sum((y->>'rejected')::numeric), 0) from jsonb_array_elements(z->'batches') y) rej,
                 (select string_agg(y->>'reason', '; ') from jsonb_array_elements(z->'batches') y where coalesce(y->>'reason', '') <> '') rem
            from jsonb_array_elements(p_lines) z) x
   where i.grn_id = p_grn and i.id = x.id;
  update po_items p set received_qty = p.received_qty - i.rejected_qty
    from grn_items i where i.grn_id = p_grn and i.po_item_id = p.id and i.rejected_qty > 0;
  update grns set status = 'DONE', qc_by = p_by, qc_at = now() where id = p_grn;
  update purchase_orders po set status = 'CLOSED', action_by = p_by, action_at = now(), reason = 'Fully received'
   where po.id = v_g.po_id and po.status = 'APPROVED'
     and not exists (select 1 from po_items i where i.po_id = po.id and i.pending_qty > 0)
     and not exists (select 1 from grns g where g.po_id = po.id and g.status = 'QC_PENDING');
  return v_g.grn_no;
end $$;
revoke execute on function qc_grn_batches(bigint, jsonb, text) from public, anon, authenticated;
revoke execute on function batch_fifo(bigint, bigint, numeric) from public, anon, authenticated;
