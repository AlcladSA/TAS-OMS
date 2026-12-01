-- Batch-wise stock, phase 3a: the batch used on a production entry (DPR). Run once in the Supabase SQL Editor, after
-- migrate-033; safe to run again.
--
-- production_consumptions.batch_no: the batch a consumption line used (top coil, bottom coil, core on the machine).
-- create_production is migrate-022's, unchanged except:
--   * it keeps each line's batch_no;
--   * a line with a batch uses that batch from the line; what of it is not on the line is auto-issued from the RM
--     store by batch no (refused when the batch has too little in both);
--   * lines with a batch are taken off the line first, then the rest oldest first (migrate-032's rule).

alter table production_consumptions add column if not exists batch_no text;

create or replace function create_production(p_head jsonb, p_items jsonb, p_usage jsonb, p_consumption jsonb default '[]'::jsonb, p_wastage jsonb default '[]'::jsonb)
returns text language plpgsql as $$
declare
  v_id bigint;
  v_no text;
  v_line bigint := (p_head->>'line')::bigint;
  v_date date := (p_head->>'date')::date;
  v_allow_neg boolean := coalesce((p_head->>'allow_negative')::boolean, false);
  v_stock_keys jsonb := '[]'::jsonb;
  v_rm_store bigint;
  v_scrap_store bigint;
  v_transfer_id bigint;
  v_iss_no text;
  v_needed_keys jsonb := '[]'::jsonb;
  rec record;
  v_curr_stock numeric;
  v_shortfall numeric;
  v_rm_bal numeric;
begin
  perform 1 from stores where id = v_line and type = 'WIP';
  if not found then raise exception 'Pick a production line (a WIP store).'; end if;
  perform lock_stock();

  -- Find the Main RM store for this line's plant
  select s.id into v_rm_store
    from stores s
   where s.plant_code = (select plant_code from stores where id = v_line)
     and s.type = 'RM'
   order by s.id asc
   limit 1;

  insert into productions (prod_date, shift, line_store_id, plan_id, operator, notes, by_name)
  values (v_date, p_head->>'shift', v_line, nullif(p_head->>'plan', '')::bigint, nullif(p_head->>'operator', ''), nullif(p_head->>'notes', ''), p_head->>'by')
  returning id, dpr_no into v_id, v_no;

  insert into production_items (production_id, plan_item_id, fg_item_id, good_qty, rejected_qty, reject_reason, reject_width, reject_length)
  select v_id, nullif(l->>'plan_item', '')::bigint, (l->>'item')::bigint, coalesce((l->>'good')::numeric, 0),
         coalesce((l->>'rejected')::numeric, 0), nullif(l->>'reason', ''),
         nullif(l->>'reject_width', '')::numeric, nullif(l->>'reject_length', '')::numeric
    from jsonb_array_elements(p_items) l;

  update plan_items pi set produced_qty = pi.produced_qty + coalesce((l->>'good')::numeric, 0)
    from jsonb_array_elements(p_items) l where pi.id = nullif(l->>'plan_item', '')::bigint;

  update production_plans pp set status = 'DONE'
   where pp.id in (select plan_id from plan_items where id in (select nullif(l->>'plan_item', '')::bigint from jsonb_array_elements(p_items) l))
     and not exists (select 1 from plan_items pi where pi.plan_id = pp.id and pi.produced_qty < pi.qty);

  -- 2a. Record detailed consumption with System vs Actual
  if jsonb_array_length(coalesce(p_consumption, '[]'::jsonb)) > 0 then
    insert into production_consumptions (
      production_id, layer_type, material_id, suggested_mat_id, system_qty, actual_qty, uom, reason, settings_snapshot, batch_no
    )
    select v_id,
           c->>'layer_type',
           (c->>'material_id')::bigint,
           nullif(c->>'suggested_mat_id', '')::bigint,
           coalesce((c->>'system_qty')::numeric, 0),
           coalesce((c->>'actual_qty')::numeric, 0),
           coalesce(c->>'uom', 'KG'),
           nullif(c->>'reason', ''),
           c->'settings_snapshot',
           nullif(upper(trim(c->>'batch_no')), '')
      from jsonb_array_elements(p_consumption) c;

    -- ponytail: one material on two lines, one with a batch and one without, can mix up their auto-issue split.
    -- Batch-wise (migrate-034): a line that names its batch (coil / core on the machine) uses that batch. Whatever of
    -- it is not on the line yet is auto-issued from the RM store by batch no; a batch found in neither is refused.
    if v_rm_store is not null then
      for rec in
        select (c->>'material_id')::bigint as mat_id, upper(trim(c->>'batch_no')) as bno,
               sum(coalesce((c->>'actual_qty')::numeric, 0)) as act_qty
          from jsonb_array_elements(p_consumption) c
         where coalesce((c->>'actual_qty')::numeric, 0) > 0 and coalesce(trim(c->>'batch_no'), '') <> ''
         group by 1, 2
      loop
        select coalesce(sum(qty), 0) into v_curr_stock
          from stock_moves where store_id = v_line and material_id = rec.mat_id and batch_no = rec.bno;
        if v_curr_stock < rec.act_qty then
          v_shortfall := rec.act_qty - v_curr_stock;
          select coalesce(sum(qty), 0) into v_rm_bal
            from stock_moves where store_id = v_rm_store and material_id = rec.mat_id and batch_no = rec.bno;
          if v_rm_bal < v_shortfall and not v_allow_neg then
            raise exception 'Batch % has only % on the line and % in the RM store: % needed.', rec.bno,
              trim_scale(greatest(v_curr_stock, 0)), trim_scale(greatest(v_rm_bal, 0)), trim_scale(rec.act_qty);
          end if;
          if v_transfer_id is null then
            v_iss_no := next_inv_no('ISS');
            insert into transfers (doc_no, doc_date, from_store_id, to_store_id, requested_by, notes, by_name, plan_id)
            values (v_iss_no, v_date, v_rm_store, v_line, 'Auto-issue (DPR)', 'Auto-issued for DPR ' || v_no, p_head->>'by', nullif(p_head->>'plan', '')::bigint)
            returning id into v_transfer_id;
          end if;
          insert into transfer_items (transfer_id, material_id, qty) values (v_transfer_id, rec.mat_id, v_shortfall);
          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note, batch_no)
          values (v_date, v_rm_store, rec.mat_id, -v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-issued to line for ' || v_no, rec.bno),
                 (v_date, v_line, rec.mat_id, v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-received on line for ' || v_no, rec.bno);
        end if;
      end loop;
    end if;

    -- Auto-issue from RM store to line store for any consumed material that is short on the line
    if v_rm_store is not null then
      for rec in
        select (c->>'material_id')::bigint as mat_id,
               sum(coalesce((c->>'actual_qty')::numeric, 0)) as act_qty
          from jsonb_array_elements(p_consumption) c
         where coalesce((c->>'actual_qty')::numeric, 0) > 0
         group by 1
      loop
        select coalesce(sum(qty), 0) into v_curr_stock
          from stock_moves
         where store_id = v_line and material_id = rec.mat_id;

        if v_curr_stock < rec.act_qty then
          v_shortfall := rec.act_qty - v_curr_stock;
          if v_transfer_id is null then
            v_iss_no := next_inv_no('ISS');
            insert into transfers (doc_no, doc_date, from_store_id, to_store_id, requested_by, notes, by_name, plan_id)
            values (v_iss_no, v_date, v_rm_store, v_line, 'Auto-issue (DPR)', 'Auto-issued for DPR ' || v_no, p_head->>'by', nullif(p_head->>'plan', '')::bigint)
            returning id into v_transfer_id;
          end if;

          insert into transfer_items (transfer_id, material_id, qty)
          values (v_transfer_id, rec.mat_id, v_shortfall);

          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note)
          values (v_date, v_rm_store, rec.mat_id, -v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-issued to line for ' || v_no);

          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note)
          values (v_date, v_line, rec.mat_id, v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-received on line for ' || v_no);

          v_needed_keys := v_needed_keys || jsonb_build_object('store', v_rm_store, 'material', rec.mat_id);
        end if;
      end loop;

      if not v_allow_neg and jsonb_array_length(v_needed_keys) > 0 then
        perform check_stock(v_needed_keys);
      end if;
    end if;

    -- Deduct actual quantities from the line store: lines with a batch first, then the rest oldest first.
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
    select v_date, v_line, (c->>'material_id')::bigint, -coalesce((c->>'actual_qty')::numeric, 0), 'USE', v_no, p_head->>'by', upper(trim(c->>'batch_no'))
      from jsonb_array_elements(p_consumption) c
     where coalesce((c->>'actual_qty')::numeric, 0) > 0 and coalesce(trim(c->>'batch_no'), '') <> '';
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
    select v_date, v_line, (c->>'material_id')::bigint, -coalesce((c->>'actual_qty')::numeric, 0), 'USE', v_no, p_head->>'by'
      from jsonb_array_elements(p_consumption) c
     where coalesce((c->>'actual_qty')::numeric, 0) > 0 and coalesce(trim(c->>'batch_no'), '') = '';

    v_stock_keys := (
      select jsonb_agg(jsonb_build_object('store', v_line, 'material', c->>'material_id'))
        from jsonb_array_elements(p_consumption) c
       where coalesce((c->>'actual_qty')::numeric, 0) > 0
    );

  -- 2b. Fallback to legacy p_usage if p_consumption not provided
  elsif jsonb_array_length(coalesce(p_usage, '[]'::jsonb)) > 0 then
    if v_rm_store is not null then
      for rec in
        select (u->>'material')::bigint as mat_id,
               sum(coalesce((u->>'qty')::numeric, 0)) as act_qty
          from jsonb_array_elements(p_usage) u
         where coalesce((u->>'qty')::numeric, 0) > 0
         group by 1
      loop
        select coalesce(sum(qty), 0) into v_curr_stock
          from stock_moves
         where store_id = v_line and material_id = rec.mat_id;

        if v_curr_stock < rec.act_qty then
          v_shortfall := rec.act_qty - v_curr_stock;
          if v_transfer_id is null then
            v_iss_no := next_inv_no('ISS');
            insert into transfers (doc_no, doc_date, from_store_id, to_store_id, requested_by, notes, by_name, plan_id)
            values (v_iss_no, v_date, v_rm_store, v_line, 'Auto-issue (DPR)', 'Auto-issued for DPR ' || v_no, p_head->>'by', nullif(p_head->>'plan', '')::bigint)
            returning id into v_transfer_id;
          end if;

          insert into transfer_items (transfer_id, material_id, qty)
          values (v_transfer_id, rec.mat_id, v_shortfall);

          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note)
          values (v_date, v_rm_store, rec.mat_id, -v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-issued to line for ' || v_no);

          insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note)
          values (v_date, v_line, rec.mat_id, v_shortfall, 'ISSUE', v_iss_no, p_head->>'by', 'Auto-received on line for ' || v_no);

          v_needed_keys := v_needed_keys || jsonb_build_object('store', v_rm_store, 'material', rec.mat_id);
        end if;
      end loop;

      if not v_allow_neg and jsonb_array_length(v_needed_keys) > 0 then
        perform check_stock(v_needed_keys);
      end if;
    end if;

    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
    select v_date, v_line, (u->>'material')::bigint, -(u->>'qty')::numeric, 'USE', v_no, p_head->>'by'
      from jsonb_array_elements(p_usage) u
     where coalesce((u->>'qty')::numeric, 0) > 0;

    v_stock_keys := (
      select jsonb_agg(jsonb_build_object('store', v_line, 'material', u->>'material'))
        from jsonb_array_elements(p_usage) u
       where coalesce((u->>'qty')::numeric, 0) > 0
    );
  end if;

  -- 2c. Validate stock on the line
  if not v_allow_neg and v_stock_keys is not null and jsonb_array_length(v_stock_keys) > 0 then
    perform check_stock(v_stock_keys);
  end if;

  -- 2d. Scrap weighed off the line: recorded on the DPR and put into the plant's Scrap Yard (stock goes up).
  -- Without a SCRAP store the DPR is refused rather than losing the kg without a trace.
  if jsonb_array_length(coalesce(p_wastage, '[]'::jsonb)) > 0 then
    select s.id into v_scrap_store
      from stores s
     where s.plant_code = (select plant_code from stores where id = v_line)
       and s.type = 'SCRAP'
     order by s.id asc
     limit 1;
    if v_scrap_store is null then
      raise exception 'This plant has no Scrap store yet: add one under Settings -> Stores (type SCRAP), or leave the scrap empty.';
    end if;
    if exists (select 1 from jsonb_array_elements(p_wastage) w
                left join materials m on m.id = (w->>'material_id')::bigint
               where m.id is null or m.category <> 'SCRAP' or coalesce((w->>'actual_kg')::numeric, 0) <= 0) then
      raise exception 'Each scrap line needs a scrap material and a weight above 0 kg.';
    end if;

    insert into production_wastage (production_id, scrap_type, material_id, expected_kg, actual_kg, note)
    select v_id, coalesce(nullif(w->>'scrap_type', ''), 'OTHER'), (w->>'material_id')::bigint,
           greatest(coalesce((w->>'expected_kg')::numeric, 0), 0), (w->>'actual_kg')::numeric, nullif(w->>'note', '')
      from jsonb_array_elements(p_wastage) w;

    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, note)
    select v_date, v_scrap_store, (w->>'material_id')::bigint, sum((w->>'actual_kg')::numeric), 'SCRAP', v_no, p_head->>'by', 'Scrap from ' || v_no
      from jsonb_array_elements(p_wastage) w
     group by (w->>'material_id')::bigint;
  end if;

  return v_no;
end $$;

revoke execute on function create_production(jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
