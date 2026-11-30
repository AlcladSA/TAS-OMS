-- Check of the batch on a production entry (migrate-034). Paste into the Supabase SQL Editor and run, AFTER
-- migrate-034. It changes NOTHING: it ends with an error whose message carries the results, and that error rolls every
-- step back.
--
-- 1. Puts a test batch TEST-COIL of 50 of a top coil into the RM store (not on the line).
-- 2. Saves a DPR that used 10 of that coil, naming batch test-coil.
--    Expected: auto-issue of TEST-COIL 10 (RM -10, line +10), use of TEST-COIL 10 on the line, and the consumption
--    line keeps batch TEST-COIL.
-- 3. Tries a DPR naming a batch that exists nowhere. Expected: refused, "Batch NO-SUCH has only 0 on the line and 0 …".
do $$
declare
  v_line bigint;
  v_rm bigint;
  v_mat bigint;
  v_fg bigint;
  v_no text;
  v_err text;
  v_out text;
begin
  select id into v_line from stores where type = 'WIP' order by id limit 1;
  select s.id into v_rm from stores s where s.type = 'RM' and s.plant_code = (select plant_code from stores where id = v_line) order by s.id limit 1;
  select id into v_mat from materials where kind = 'TOP_COIL' order by id limit 1;
  select id into v_fg from fg_items where not coalesce(b_grade, false) order by id limit 1;

  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
  values (current_date, v_rm, v_mat, 50, 'ADJUST', 'TEST', 'test', 'TEST-COIL');

  v_no := create_production(
    jsonb_build_object('date', current_date, 'shift', 'DAY', 'line', v_line, 'by', 'test'),
    jsonb_build_array(jsonb_build_object('item', v_fg, 'good', 1, 'rejected', 0)),
    '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('layer_type', 'TOP_COIL', 'material_id', v_mat, 'system_qty', 10, 'actual_qty', 10, 'uom', 'KG', 'batch_no', 'test-coil')),
    '[]'::jsonb);

  v_out := format('%s saved. Moves: %s. Consumption batch: %s', v_no,
    (select string_agg(format('%s %s %s %s', m.ref_type, s.name, m.batch_no, trim_scale(m.qty)), ' | ' order by m.id)
       from stock_moves m join stores s on s.id = m.store_id
      where m.material_id = v_mat and m.created_at = now() and m.ref_no <> 'TEST'),
    (select string_agg(coalesce(batch_no, '-'), ', ') from production_consumptions where production_id = (select id from productions where dpr_no = v_no)));

  begin
    perform create_production(
      jsonb_build_object('date', current_date, 'shift', 'DAY', 'line', v_line, 'by', 'test'),
      jsonb_build_array(jsonb_build_object('item', v_fg, 'good', 1, 'rejected', 0)),
      '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('layer_type', 'TOP_COIL', 'material_id', v_mat, 'system_qty', 10, 'actual_qty', 10, 'uom', 'KG', 'batch_no', 'NO-SUCH')),
      '[]'::jsonb);
    v_err := 'NOT refused!';
  exception when others then v_err := sqlerrm;
  end;
  raise exception 'TEST RESULT (rolled back, nothing saved): % || Unknown batch: %', v_out, v_err;
end $$;
