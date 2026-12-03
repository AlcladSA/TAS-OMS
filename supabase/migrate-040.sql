-- Opening stock shows under Opening, not In. Run once in the Supabase SQL Editor; safe to run again.
--
-- The stock pages (RM & FG IMS) show Opening / In / Out / Closing for a period. Opening was only what moved
-- before the period's first day, so opening stock loaded with a date inside the period (the usual case: it is
-- loaded today) was counted as In. Now a move of type OPENING always counts as Opening, whatever its date;
-- In and Out leave those moves out. Opening + In - Out = Closing still holds, and Closing does not change.
-- Same change for raw material (stock_summary) and finished goods (fg_stock_summary). No data is touched.

create or replace function stock_summary(p_from date, p_to date, p_plant text default null, p_store bigint default null)
returns table (store_id bigint, store text, plant_code text, material_id bigint, code text, name text, category text,
               uom text, min_level numeric, max_level numeric, opening numeric, inward numeric, outward numeric, closing numeric)
language sql stable as $$
  select s.id, s.name, s.plant_code, m.id, m.code, m.name, m.category, m.uom, m.min_level, m.max_level,
         coalesce(sum(v.qty) filter (where v.move_date < p_from or v.ref_type = 'OPENING'), 0),
         coalesce(sum(v.qty) filter (where v.move_date >= p_from and v.ref_type <> 'OPENING' and v.qty > 0), 0),
         coalesce(-sum(v.qty) filter (where v.move_date >= p_from and v.ref_type <> 'OPENING' and v.qty < 0), 0),
         sum(v.qty)
    from stock_moves v
    join stores s on s.id = v.store_id
    join materials m on m.id = v.material_id
   where v.move_date <= p_to
     and (p_plant is null or s.plant_code = p_plant)
     and (p_store is null or s.id = p_store)
   group by s.id, m.id
   order by s.plant_code, s.name, m.code
$$;

create or replace function fg_stock_summary(p_from date, p_to date, p_store bigint default null)
returns table (store_id bigint, store text, plant_code text, fg_item_id bigint, code text, color_name text, b_grade boolean,
               m2_per_pc numeric, opening numeric, inward numeric, outward numeric, closing numeric)
language sql stable as $$
  select s.id, s.name, s.plant_code, f.id, f.code, f.color_name, f.b_grade, f.m2_per_pc,
         coalesce(sum(v.qty) filter (where v.move_date < p_from or v.ref_type = 'OPENING'), 0),
         coalesce(sum(v.qty) filter (where v.move_date >= p_from and v.ref_type <> 'OPENING' and v.qty > 0), 0),
         coalesce(-sum(v.qty) filter (where v.move_date >= p_from and v.ref_type <> 'OPENING' and v.qty < 0), 0),
         sum(v.qty)
    from fg_moves v join stores s on s.id = v.store_id join fg_items f on f.id = v.fg_item_id
   where v.move_date <= p_to and (p_store is null or s.id = p_store)
   group by s.id, f.id
   order by s.plant_code, s.name, f.code
$$;

revoke execute on function stock_summary(date, date, text, bigint) from public, anon, authenticated;
revoke execute on function fg_stock_summary(date, date, bigint)    from public, anon, authenticated;

-- Check after running: every row must balance. This returns 0 when it does.
-- select count(*) from stock_summary(current_date - 30, current_date) where opening + inward - outward <> closing;
