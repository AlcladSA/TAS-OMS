-- Batch-wise stock, phase 2: issue to line with chosen batches. Run once in the Supabase SQL Editor, after
-- migrate-032; safe to run again.
--
-- create_transfer takes an optional batch split per line: p_lines: [{ material, qty, batches: [{ batch_no, qty }] }].
-- With batches, each one comes out of the from store and goes into the to store under the same batch no, and each
-- chosen batch must have that much left in the from store. Without batches the oldest-first rule (migrate-032) splits
-- the line, as before. transfer_items keeps one row per line with its total.

create or replace function create_transfer(p_head jsonb, p_lines jsonb) returns text language plpgsql as $$
declare
  v_id bigint;
  v_no text;
  v_date date := (p_head->>'date')::date;
  v_from bigint := (p_head->>'from')::bigint;
  v_to bigint := (p_head->>'to')::bigint;
  v_l jsonb;
  v_b jsonb;
  v_bal numeric;
begin
  perform lock_stock();
  insert into transfers (doc_date, from_store_id, to_store_id, requested_by, notes, by_name)
  values (v_date, v_from, v_to, nullif(p_head->>'requested_by', ''), nullif(p_head->>'notes', ''), p_head->>'by')
  returning id, doc_no into v_id, v_no;
  insert into transfer_items (transfer_id, material_id, qty)
  select v_id, (x->>'material')::bigint, (x->>'qty')::numeric from jsonb_array_elements(p_lines) x;

  for v_l in select value from jsonb_array_elements(p_lines) loop
    if jsonb_array_length(coalesce(v_l->'batches', '[]')) = 0 then
      -- No batches chosen: out then in, and the batch rule splits both sides oldest first.
      insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
      values (v_date, v_from, (v_l->>'material')::bigint, -(v_l->>'qty')::numeric, 'ISSUE', v_no, p_head->>'by'),
             (v_date, v_to,   (v_l->>'material')::bigint,  (v_l->>'qty')::numeric, 'ISSUE', v_no, p_head->>'by');
    else
      if abs((select sum((x->>'qty')::numeric) from jsonb_array_elements(v_l->'batches') x) - (v_l->>'qty')::numeric) > 0.0005 then
        raise exception 'The batches of a line must add up to its quantity.';
      end if;
      for v_b in select value from jsonb_array_elements(v_l->'batches') where (value->>'qty')::numeric > 0 loop
        select coalesce(sum(qty), 0) into v_bal from stock_moves
         where store_id = v_from and material_id = (v_l->>'material')::bigint and batch_no = v_b->>'batch_no';
        if v_bal < (v_b->>'qty')::numeric then
          raise exception 'Batch % has only % left in that store.', v_b->>'batch_no', trim_scale(v_bal);
        end if;
        insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
        values (v_date, v_from, (v_l->>'material')::bigint, -(v_b->>'qty')::numeric, 'ISSUE', v_no, p_head->>'by', v_b->>'batch_no'),
               (v_date, v_to,   (v_l->>'material')::bigint,  (v_b->>'qty')::numeric, 'ISSUE', v_no, p_head->>'by', v_b->>'batch_no');
      end loop;
    end if;
  end loop;
  perform check_stock((select jsonb_agg(jsonb_build_object('store', v_from, 'material', x->>'material')) from jsonb_array_elements(p_lines) x));
  return v_no;
end $$;
revoke execute on function create_transfer(jsonb, jsonb) from public, anon, authenticated;

-- Fix for migrate-032: its qc_grn_batches named a query alias l like a variable ("column reference l is ambiguous"),
-- so saving a GRN check failed. Same function, alias renamed.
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
