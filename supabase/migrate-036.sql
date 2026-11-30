-- Batch-wise raw-material stock, phase 3b: pick batches when issuing RM for a production order (Issue RM).
-- Run once in the Supabase SQL Editor, after migrate-032 (and migrate-024); safe to run again.
--
-- auto_issue_plan_batches (and auto_issue_plan): accepts optional batches per line:
--   p_lines: [{ material, qty, batches?: [{ batch_no, qty }] }]
-- When a line provides batches, those exact batches move from the plant's RM store to the line (refused if a batch
-- lacks stock or the batch quantities don't add up to the shortfall); when omitted, oldest batches move first (FIFO).

create or replace function auto_issue_plan(p_plan_id bigint, p_lines jsonb, p_by text)
returns text language plpgsql as $$
declare
  v_plan record;
  v_rm_store bigint;
  v_transfer_id bigint;
  v_iss_no text;
  v_stock_keys jsonb := '[]'::jsonb;
  rec record;
  pos record;
  v_b record;
  v_bal numeric;
  v_have numeric;
  v_shortfall numeric;
begin
  select p.id, p.plan_no, p.plan_date, p.line_store_id, p.status, s.plant_code
    into v_plan
    from production_plans p join stores s on s.id = p.line_store_id
   where p.id = p_plan_id;
  if not found then raise exception 'Production order not found.'; end if;
  if v_plan.status <> 'OPEN' then raise exception 'Production order % is not open.', v_plan.plan_no; end if;

  select s.id into v_rm_store from stores s where s.plant_code = v_plan.plant_code and s.type = 'RM' order by s.id asc limit 1;
  if v_rm_store is null then raise exception 'No RM store found for plant %.', v_plan.plant_code; end if;

  perform lock_stock();

  for rec in
    select (l->>'material')::bigint as material_id,
           sum((l->>'qty')::numeric) as needed_qty,
           (array_agg(l->'batches') filter (where jsonb_array_length(coalesce(l->'batches', '[]'::jsonb)) > 0))[1] as batches
      from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
     where nullif(l->>'material', '') is not null and coalesce((l->>'qty')::numeric, 0) > 0
     group by 1
  loop
    select * into pos from plan_rm_position(p_plan_id) x where x.material_id = rec.material_id;
    -- This order's own material on the line, plus line stock no open order holds (manual issues, leftovers).
    v_have := greatest(coalesce(pos.issued, 0) - coalesce(pos.used, 0), 0)
            + greatest(coalesce(pos.line_stock, 0) - greatest(coalesce(pos.issued, 0) - coalesce(pos.used, 0), 0) - coalesce(pos.held_by_others, 0), 0);
    if v_have < rec.needed_qty then
      v_shortfall := round(rec.needed_qty - v_have, 3);
      if v_transfer_id is null then
        v_iss_no := next_inv_no('ISS');
        insert into transfers (doc_no, doc_date, from_store_id, to_store_id, requested_by, notes, by_name, plan_id)
        values (v_iss_no, v_plan.plan_date, v_rm_store, v_plan.line_store_id, 'Issue RM (production order)', 'Issued for ' || v_plan.plan_no, p_by, p_plan_id)
        returning id into v_transfer_id;
      end if;
      insert into transfer_items (transfer_id, material_id, qty) values (v_transfer_id, rec.material_id, v_shortfall);

      if jsonb_array_length(coalesce(rec.batches, '[]'::jsonb)) = 0 then
        insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
        values (v_plan.plan_date, v_rm_store, rec.material_id, -v_shortfall, 'ISSUE', v_iss_no, p_by),
               (v_plan.plan_date, v_plan.line_store_id, rec.material_id, v_shortfall, 'ISSUE', v_iss_no, p_by);
      else
        if abs(coalesce((select sum((x->>'qty')::numeric) from jsonb_array_elements(rec.batches) x where coalesce((x->>'qty')::numeric, 0) > 0), 0) - v_shortfall) > 0.001 then
          raise exception 'The batches chosen must add up to what will be issued (%).', trim_scale(v_shortfall);
        end if;
        for v_b in
          select upper(trim(x->>'batch_no')) as bno, sum((x->>'qty')::numeric) as qty
            from jsonb_array_elements(rec.batches) x
           where coalesce((x->>'qty')::numeric, 0) > 0
           group by 1
        loop
          if coalesce(v_b.bno, '') = '' then raise exception 'Batch number is required.'; end if;
          select coalesce(sum(qty), 0) into v_bal from stock_moves
           where store_id = v_rm_store and material_id = rec.material_id and batch_no = v_b.bno;
          if v_bal < v_b.qty then
            raise exception 'Batch % has only % left in the RM store.', v_b.bno, trim_scale(greatest(v_bal, 0));
          end if;
          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
          values (v_plan.plan_date, v_rm_store, rec.material_id, -v_b.qty, 'ISSUE', v_iss_no, p_by, v_b.bno),
                 (v_plan.plan_date, v_plan.line_store_id, rec.material_id, v_b.qty, 'ISSUE', v_iss_no, p_by, v_b.bno);
        end loop;
      end if;

      v_stock_keys := v_stock_keys || jsonb_build_object('store', v_rm_store, 'material', rec.material_id);
    end if;
  end loop;

  if jsonb_array_length(v_stock_keys) > 0 then perform check_stock(v_stock_keys); end if;
  return coalesce(v_iss_no, 'ALREADY_STOCKED');
end $$;
revoke execute on function auto_issue_plan(bigint, jsonb, text) from public, anon, authenticated;

-- Marker function used when custom batches were chosen so older databases that haven't run migrate-036 error clearly
-- instead of silently ignoring chosen batches and using FIFO.
create or replace function auto_issue_plan_batches(p_plan_id bigint, p_lines jsonb, p_by text)
returns text language sql as $$ select auto_issue_plan(p_plan_id, p_lines, p_by); $$;
revoke execute on function auto_issue_plan_batches(bigint, jsonb, text) from public, anon, authenticated;
