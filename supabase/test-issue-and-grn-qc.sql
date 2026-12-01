-- Check of issue with chosen batches (migrate-033) and GRN QC with typed batches (migrate-032/033).
-- Paste into the Supabase SQL Editor and run. It changes NOTHING: it ends with an error whose message carries the
-- results, and that error rolls every step back.
--
-- 1. Issues 3 of a material from its RM store's OPENING batch to a line, naming the batch.
--    Expected: "Issue: Main RM Store OPENING -3 | ACP Line 1 OPENING 3".
-- 2. Checks the first GRN waiting for QC: its first line split into batch LOT-TEST (all but 10) and a blank batch
--    (10, of which 2 rejected). Expected: batches LOT-TEST and B-<GRN no>-01, stock in = received - 2 under those
--    two batches, GRN status DONE.
do $$
declare
  v_store bigint;
  v_line bigint;
  v_mat bigint;
  v_no text;
  v_out text;
  v_grn grns;
  v_item grn_items;
  v_lines jsonb;
begin
  select b.store_id, b.material_id into v_store, v_mat
    from batch_stock b join stores s on s.id = b.store_id
   where s.type = 'RM' and b.batch_no = 'OPENING' and b.qty > 10 order by b.qty limit 1;
  select id into v_line from stores where type = 'WIP' limit 1;
  v_no := create_transfer(jsonb_build_object('from', v_store, 'to', v_line, 'date', current_date, 'by', 'test'),
                          jsonb_build_array(jsonb_build_object('material', v_mat, 'qty', 3,
                            'batches', jsonb_build_array(jsonb_build_object('batch_no', 'OPENING', 'qty', 3)))));
  select 'Issue ' || v_no || ': ' || string_agg(format('%s %s %s', s.name, m.batch_no, trim_scale(m.qty)), ' | ' order by m.id) into v_out
    from stock_moves m join stores s on s.id = m.store_id where m.ref_no = v_no;

  select * into v_grn from grns where status = 'QC_PENDING' order by id limit 1;
  if v_grn.id is null then
    v_out := v_out || '. No GRN waiting for QC, so GRN part skipped.';
  else
    select * into v_item from grn_items where grn_id = v_grn.id order by id limit 1;
    select jsonb_agg(jsonb_build_object('id', i.id, 'batches',
             case when i.id = v_item.id and i.qty > 10 then jsonb_build_array(
                    jsonb_build_object('batch_no', 'lot-test', 'supplier_batch', 'SUP-1', 'qty', i.qty - 10, 'rejected', 0),
                    jsonb_build_object('batch_no', '', 'qty', 10, 'rejected', 2, 'reason', 'test reject'))
                  else jsonb_build_array(jsonb_build_object('batch_no', '', 'qty', i.qty, 'rejected', 0)) end))
      into v_lines from grn_items i where i.grn_id = v_grn.id;
    perform qc_grn_batches(v_grn.id, v_lines, 'test');
    v_out := v_out || format('. GRN %s (received %s): batches %s; stock in %s; status %s', v_grn.grn_no, trim_scale(v_item.qty),
      (select string_agg(format('%s %s rej %s', batch_no, trim_scale(qty), trim_scale(rejected_qty)), ', ' order by id) from grn_batches where grn_item_id = v_item.id),
      (select string_agg(format('%s %s', batch_no, trim_scale(qty)), ', ' order by id) from stock_moves where ref_type = 'GRN' and ref_no = v_grn.grn_no and material_id = v_item.material_id),
      (select status from grns where id = v_grn.id));
  end if;
  raise exception 'TEST RESULT (rolled back, nothing saved): %', v_out;
end $$;
