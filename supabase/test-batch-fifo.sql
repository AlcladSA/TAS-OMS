-- Check of batch-wise stock (migrate-032). Paste into the Supabase SQL Editor and run. It changes NOTHING:
-- it ends with an error whose message carries the results, and that error rolls every step back.
--
-- It takes one material with opening stock in an RM store, adds a newer batch TEST-NEW of 100, then issues
-- (opening + 5) to a production line with no batch named. Expected: the RM store's Opening is used up first and 5
-- comes from TEST-NEW (95 left there); the line receives the same split.
do $$
declare
  v_store bigint;
  v_line bigint;
  v_mat bigint;
  v_q numeric;
  v_out text;
begin
  select b.store_id, b.material_id, b.qty into v_store, v_mat, v_q
    from batch_stock b join stores s on s.id = b.store_id
   where s.type = 'RM' and b.batch_no = 'OPENING' and b.qty > 10
   order by b.qty limit 1;
  select id into v_line from stores where type = 'WIP' limit 1;
  if v_store is null or v_line is null then raise exception 'No RM opening stock or no production line to test with.'; end if;

  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no)
  values (current_date, v_store, v_mat, 100, 'ADJUST', 'TEST', 'test', 'TEST-NEW');
  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
  values (current_date, v_store, v_mat, -(v_q + 5), 'ISSUE', 'ISS-TEST', 'test'),
         (current_date, v_line,  v_mat,  (v_q + 5), 'ISSUE', 'ISS-TEST', 'test');

  select string_agg(format('%s: %s %s', s.name, m.batch_no, trim_scale(m.qty)), ' | ' order by s.name, m.id) into v_out
    from stock_moves m join stores s on s.id = m.store_id
   where m.ref_no = 'ISS-TEST';
  v_out := format('Opening was %s. Issue split -> %s. RM store now: %s', trim_scale(v_q), v_out,
    (select string_agg(format('%s %s', batch_no, trim_scale(qty)), ', ') from batch_stock where store_id = v_store and material_id = v_mat));
  raise exception 'TEST RESULT (rolled back, nothing saved): %', v_out;
end $$;
