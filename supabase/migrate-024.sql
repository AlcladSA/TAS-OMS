-- Production orders (Option C). Run once in the Supabase SQL Editor; safe to run again, also on a database that ran
-- an earlier migrate-024.
--
-- A production order (production_plans) makes ONE product (one BOM) on one line, date and shift, with one line per
-- customer order that needs it (plan_items.order_item_id) and an optional line for stock. Its steps:
-- created → RM issued (released_at; or started anyway, release_note) → made (plan_items.produced_qty, entries over
-- several shifts) → QC (passed pieces reserved for the customer order) → done, closed short or cancelled.
--
-- 1. plan_items: order line + remark. production_plans: fg_item_id (the one product), released_at, release_note,
--    close_reason, status CANCELLED.
-- 2. create_plan: P + plan date + running number (P20261129-001); one product only; order lines must be that product.
-- 3. plan_rm_position: raw material per production order on its line: issued to it, used by it, on the line, held
--    by other open orders. auto_issue_plan issues only what this order is short of, never counting material
--    issued for another order.
-- 4. QC reserves passed pieces for the customer order they were made for.

-- 1. Columns
alter table plan_items add column if not exists order_item_id bigint references order_items on delete set null;
alter table plan_items add column if not exists order_id bigint references orders on delete set null;
alter table plan_items add column if not exists remark text;
create index if not exists plan_items_order_item_idx on plan_items (order_item_id);

alter table production_plans add column if not exists fg_item_id bigint references fg_items;
alter table production_plans add column if not exists released_at timestamptz;
alter table production_plans add column if not exists release_note text;
alter table production_plans add column if not exists close_reason text;
alter table production_plans drop constraint if exists production_plans_status_check;
alter table production_plans add constraint production_plans_status_check check (status in ('OPEN', 'DONE', 'CANCELLED'));

-- Orders made before this file: their product, and released if already issued to or produced on the line.
update production_plans p set fg_item_id = (select min(fg_item_id) from plan_items where plan_id = p.id) where fg_item_id is null;
update production_plans p set released_at = coalesce(
    (select min(t.created_at) from transfers t where t.plan_id = p.id),
    (select min(x.created_at) from productions x where x.plan_id = p.id))
 where released_at is null
   and (exists (select 1 from transfers t where t.plan_id = p.id) or exists (select 1 from productions x where x.plan_id = p.id));

-- 2. Create a production order. p_head: { date, shift, line, notes, by }; p_lines: [{ item, qty, order_item?, remark? }]
create or replace function create_plan(p_head jsonb, p_lines jsonb) returns text language plpgsql as $$
declare
  v_id bigint;
  v_date date := (p_head->>'date')::date;
  v_pre text := 'P' || to_char((p_head->>'date')::date, 'YYYYMMDD') || '-';
  v_no text;
  v_item bigint;
begin
  perform 1 from stores where id = (p_head->>'line')::bigint and type = 'WIP';
  if not found then raise exception 'Pick a production line (a WIP store).'; end if;
  if (select count(distinct (l->>'item')::bigint) from jsonb_array_elements(p_lines) l) <> 1 then
    raise exception 'A production order makes one product: plan each product on its own order.';
  end if;
  select (l->>'item')::bigint into v_item from jsonb_array_elements(p_lines) l limit 1;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'qty')::numeric, 0) <= 0) then
    raise exception 'Every line needs pieces above 0.';
  end if;
  -- An order line must be for the same product as the production order.
  if exists (select 1 from jsonb_array_elements(p_lines) l join order_items oi on oi.id = nullif(l->>'order_item', '')::bigint
              where oi.fg_item_id is distinct from v_item) then
    raise exception 'A line does not match its customer order: reload the page and plan again.';
  end if;

  perform pg_advisory_xact_lock(hashtext('plan_no'));  -- two orders for the same day can't take the same number
  select v_pre || lpad((coalesce(max(substring(plan_no from length(v_pre) + 1)::int), 0) + 1)::text, 3, '0') into v_no
    from production_plans
   where left(plan_no, length(v_pre)) = v_pre and substring(plan_no from length(v_pre) + 1) ~ '^[0-9]+$';

  insert into production_plans (plan_no, plan_date, shift, line_store_id, notes, by_name, fg_item_id)
  values (v_no, v_date, p_head->>'shift', (p_head->>'line')::bigint, nullif(p_head->>'notes', ''), p_head->>'by', v_item)
  returning id into v_id;
  insert into plan_items (plan_id, fg_item_id, qty, order_item_id, order_id, remark)
  select v_id, v_item, (l->>'qty')::numeric, oi.id, oi.order_id, nullif(l->>'remark', '')
    from jsonb_array_elements(p_lines) l
    left join order_items oi on oi.id = nullif(l->>'order_item', '')::bigint;
  return v_no;
end $$;

-- 3. Raw material of one production order on its line, per material: issued to it (transfers for it, to the line),
--    used by it (its production entries), on the line now, and still held by the other open orders on that line.
create or replace function plan_rm_position(p_plan bigint)
returns table (material_id bigint, issued numeric, used numeric, line_stock numeric, held_by_others numeric)
language sql stable as $$
  with p as (select id, line_store_id from production_plans where id = p_plan),
  iss as (select t.plan_id, ti.material_id, sum(ti.qty) q from transfer_items ti join transfers t on t.id = ti.transfer_id
           join p on t.to_store_id = p.line_store_id where t.plan_id is not null group by 1, 2),
  use as (select x.plan_id, c.material_id, sum(c.actual_qty) q from production_consumptions c join productions x on x.id = c.production_id
           join p on x.line_store_id = p.line_store_id where x.plan_id is not null group by 1, 2),
  bal as (select coalesce(i.plan_id, u.plan_id) plan_id, coalesce(i.material_id, u.material_id) material_id,
                 coalesce(i.q, 0) issued, coalesce(u.q, 0) used
            from iss i full join use u on u.plan_id = i.plan_id and u.material_id = i.material_id),
  mats as (select material_id from bal union select material_id from stock_moves where store_id = (select line_store_id from p))
  select m.material_id,
         coalesce((select issued from bal where plan_id = p_plan and material_id = m.material_id), 0),
         coalesce((select used from bal where plan_id = p_plan and material_id = m.material_id), 0),
         coalesce((select sum(qty) from stock_moves where store_id = (select line_store_id from p) and material_id = m.material_id), 0),
         coalesce((select sum(greatest(b.issued - b.used, 0)) from bal b join production_plans o on o.id = b.plan_id
                    where b.plan_id <> p_plan and o.status = 'OPEN' and b.material_id = m.material_id), 0)
    from mats m
$$;

-- Issue raw material to the line for one production order. p_lines: [{ material, qty }] = what the order needs on
-- the line. Only its shortfall moves from the plant's RM store: needed − (left from what was issued to this order +
-- material on the line no open order holds). Material issued for another order is never counted.
-- Returns the issue no, or 'ALREADY_STOCKED' when nothing had to move.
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
    select (l->>'material')::bigint as material_id, sum((l->>'qty')::numeric) as needed_qty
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
      insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
      values (v_plan.plan_date, v_rm_store, rec.material_id, -v_shortfall, 'ISSUE', v_iss_no, p_by);
      insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
      values (v_plan.plan_date, v_plan.line_store_id, rec.material_id, v_shortfall, 'ISSUE', v_iss_no, p_by);
      v_stock_keys := v_stock_keys || jsonb_build_object('store', v_rm_store, 'material', rec.material_id);
    end if;
  end loop;

  if jsonb_array_length(v_stock_keys) > 0 then perform check_stock(v_stock_keys); end if;
  return coalesce(v_iss_no, 'ALREADY_STOCKED');
end $$;

-- 4. QC pass pieces of a production order line made for a customer order are reserved for that order (ready to
--    ship), up to what the order still needs and, when orders use FG stock, what is free in the FG store.
create or replace function fg_reserve_for_plan_orders(p_items bigint[], p_by text) returns void language plpgsql as $$
declare
  v_store bigint := fg_order_store();
  v_link boolean := app_setting('fg_link') = 'true';
  r record;
  v_free numeric;
  v_add numeric;
begin
  for r in
    select l.id, l.order_id, l.fg_item_id, l.balance, l.ready, pp.plan_no, sum(x.qc_pass) pass
      from production_items x
      join plan_items pl on pl.id = x.plan_item_id
      join production_plans pp on pp.id = pl.plan_id
      join open_order_lines() l on l.id = pl.order_item_id
     where x.id = any (p_items) and coalesce(x.qc_pass, 0) > 0
     group by l.id, l.order_id, l.fg_item_id, l.balance, l.ready, pp.plan_no
     order by l.order_id, l.id
  loop
    v_add := least(r.pass, r.balance - r.ready);
    if v_link and v_store is not null then
      select coalesce((select sum(qty) from fg_moves where store_id = v_store and fg_item_id = r.fg_item_id), 0)
           - coalesce((select sum(ready) from open_order_lines() where fg_item_id = r.fg_item_id), 0) into v_free;
      v_add := least(v_add, v_free);
    end if;
    continue when v_add <= 0;
    update order_items set ready_qty = coalesce(ready_qty, 0) + v_add, ready_at = now(), production_status = 'Ready for Dispatch' where id = r.id;
    insert into order_events (order_id, by_name, action, detail)
    select r.order_id, p_by, 'Marked ready for dispatch', 'Line ' || item_no || ': +' || trim_scale(v_add) || ' PCS passed QC on ' || r.plan_no || ' (automatic)'
      from order_items where id = r.id;
  end loop;
end $$;

-- QC as in migrate-017, plus the reservation for the order the pieces were made for.
create or replace function qc_production(p_lines jsonb, p_by text) returns int language plpgsql as $$
declare
  v_bad int;
  v_items bigint[];
begin
  perform lock_stock();
  select count(*) into v_bad
    from jsonb_array_elements(p_lines) l
    left join production_items pi on pi.id = (l->>'id')::bigint and pi.qc_at is null
   where pi.id is null
      or coalesce((l->>'pass')::numeric, 0) < 0 or coalesce((l->>'b')::numeric, 0) < 0 or coalesce((l->>'reject')::numeric, 0) < 0
      or coalesce((l->>'pass')::numeric, 0) + coalesce((l->>'b')::numeric, 0) + coalesce((l->>'reject')::numeric, 0) <> pi.good_qty;
  if v_bad > 0 then raise exception 'On every row pass + B-grade + reject must equal the good pieces produced (and QC not done yet) - refresh and try again.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l join production_items pi on pi.id = (l->>'id')::bigint
              join productions p on p.id = pi.production_id join stores ln on ln.id = p.line_store_id
             where not exists (select 1 from stores s where s.plant_code = ln.plant_code and s.type = 'FG')) then
    raise exception 'That plant has no FG store yet: add one under Settings -> Stores (type FG).';
  end if;
  update production_items pi
     set qc_pass = coalesce((l->>'pass')::numeric, 0), qc_b = coalesce((l->>'b')::numeric, 0),
         qc_reject = coalesce((l->>'reject')::numeric, 0), qc_reason = nullif(l->>'reason', ''), qc_by = p_by, qc_at = now()
    from jsonb_array_elements(p_lines) l where pi.id = (l->>'id')::bigint;
  -- FG store of the plant the line belongs to (the first one, if there are several).
  with q as (
    select pi.*, p.prod_date, p.dpr_no,
           (select s.id from stores s join stores ln on ln.plant_code = s.plant_code where ln.id = p.line_store_id and s.type = 'FG' order by s.id limit 1) fg_store
      from production_items pi join productions p on p.id = pi.production_id
     where pi.id in (select (l->>'id')::bigint from jsonb_array_elements(p_lines) l)
  ), m as (
    select prod_date, fg_store, fg_item_id, qc_pass qty, dpr_no from q where qc_pass > 0
    union all
    select q.prod_date, q.fg_store, fg_item_for(f.brand, f.grade, f.color_code, f.color_name, f.core, f.skin, f.width, f.length, f.thickness, true), q.qc_b, q.dpr_no
      from q join fg_items f on f.id = q.fg_item_id where q.qc_b > 0
  ), ins as (
    insert into fg_moves (move_date, store_id, fg_item_id, qty, ref_type, ref_no, by_name)
    select prod_date, fg_store, fg_item_id, qty, 'QC', dpr_no, p_by from m returning fg_item_id
  )
  select array_agg(distinct fg_item_id) into v_items from ins;
  -- Passed pieces made for a customer order (production order line) are reserved for that order first; whatever
  -- is left goes to the oldest orders as before (setting "Reserve new FG for oldest orders").
  perform fg_reserve_for_plan_orders(array(select (l->>'id')::bigint from jsonb_array_elements(p_lines) l), p_by);
  perform fg_auto_reserve(coalesce(v_items, '{}'), p_by);
  return jsonb_array_length(p_lines);
end $$;

-- Only the server (service role) may call these.
revoke execute on function create_plan(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function plan_rm_position(bigint) from public, anon, authenticated;
revoke execute on function auto_issue_plan(bigint, jsonb, text) from public, anon, authenticated;
revoke execute on function fg_reserve_for_plan_orders(bigint[], text) from public, anon, authenticated;
revoke execute on function qc_production(jsonb, text) from public, anon, authenticated;
