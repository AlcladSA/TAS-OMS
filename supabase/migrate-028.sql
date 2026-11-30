-- Cut B-grade sheets to another size. Run once in the Supabase SQL Editor; safe to run again.
--
-- A B-grade sheet can be cut into one or more smaller pieces (same panel, new width x length). The pieces are A-grade
-- when the cut took the mark away, else still B-grade. What is left over (sheets' m2 minus pieces' m2) goes into the
-- plant's Scrap Yard as rejected panels of that grade (REJ-<grade>, migrate-025), ready for strip / regrind / sale.

alter table fg_moves drop constraint if exists fg_moves_ref_type_check;
alter table fg_moves add constraint fg_moves_ref_type_check check (ref_type in ('OPENING', 'ADJUST', 'QC', 'DISPATCH', 'CUT'));
alter table stock_moves drop constraint if exists stock_moves_ref_type_check;
alter table stock_moves add constraint stock_moves_ref_type_check
  check (ref_type in ('OPENING', 'ADJUST', 'GRN', 'ISSUE', 'USE', 'SCRAP', 'REJECT', 'STRIP', 'REGRIND', 'SALE', 'CUT'));

create table if not exists fg_cuts (
  id           bigint generated always as identity primary key,
  doc_no       text not null unique,
  cut_date     date not null,
  store_id     bigint not null references stores,       -- FG store the sheets come from and the pieces go to
  from_item_id bigint not null references fg_items,
  sheets       numeric not null check (sheets > 0),
  to_item_id   bigint not null references fg_items,
  pieces       numeric not null check (pieces > 0),
  offcut_m2    numeric not null check (offcut_m2 >= 0),
  note         text,
  by_name      text,
  created_at   timestamptz not null default now()
);
alter table fg_cuts enable row level security; -- no policies: only the server (service role) reads it

-- p_head: { date, store, item (B-grade source), sheets, width, length, pieces, a_grade (true = pieces are A-grade), note, by }
create or replace function cut_fg(p_head jsonb) returns text language plpgsql as $$
declare
  v_src fg_items;
  v_store stores;
  v_scrap bigint;
  v_to bigint;
  v_no text;
  v_date date := (p_head->>'date')::date;
  v_sheets numeric := (p_head->>'sheets')::numeric;
  v_pieces numeric := (p_head->>'pieces')::numeric;
  v_w numeric := (p_head->>'width')::numeric;
  v_l numeric := (p_head->>'length')::numeric;
  v_off numeric;
begin
  select * into v_src from fg_items where id = (p_head->>'item')::bigint;
  if v_src.id is null then raise exception 'Pick the B-grade sheet to cut.'; end if;
  if not v_src.b_grade then raise exception 'Only B-grade sheets can be cut.'; end if;
  select * into v_store from stores where id = (p_head->>'store')::bigint and type = 'FG';
  if v_store.id is null then raise exception 'Pick the FG store the sheets are in.'; end if;
  if not coalesce(v_sheets > 0 and v_sheets = trunc(v_sheets), false) then raise exception 'Sheets taken must be a whole number above 0.'; end if;
  if not coalesce(v_pieces > 0 and v_pieces = trunc(v_pieces), false) then raise exception 'Pieces made must be a whole number above 0.'; end if;
  if not coalesce(v_w > 0 and v_l > 0, false) then raise exception 'Type the new width and length.'; end if;
  if v_w > v_src.width or v_l > v_src.length then
    raise exception 'A % x % piece does not fit in a % x % sheet.', trim_scale(v_w), trim_scale(v_l), trim_scale(v_src.width), trim_scale(v_src.length);
  end if;
  -- ponytail: checks the area, not the cutting layout; the floor knows how the pieces nest in a sheet.
  v_off := round(v_sheets * v_src.m2_per_pc - v_pieces * v_w * v_l / 1000000, 3);
  if v_off < 0 then
    raise exception '% pieces of % x % need more than % sheet(s).', trim_scale(v_pieces), trim_scale(v_w), trim_scale(v_l), trim_scale(v_sheets);
  end if;
  v_to := fg_item_for(v_src.brand, v_src.grade, v_src.color_code, v_src.color_name, v_src.core, v_src.skin, v_w, v_l, v_src.thickness,
                      not coalesce((p_head->>'a_grade')::boolean, false));
  if v_to = v_src.id then raise exception 'Same size and grade: nothing to cut.'; end if;
  if v_off > 0 then
    select s.id into v_scrap from stores s where s.plant_code = v_store.plant_code and s.type = 'SCRAP' order by s.id limit 1;
    if v_scrap is null then raise exception 'This plant has no Scrap store yet: add one under Settings -> Stores (type SCRAP).'; end if;
  end if;

  perform lock_stock();
  v_no := next_inv_no('CUT');
  insert into fg_cuts (doc_no, cut_date, store_id, from_item_id, sheets, to_item_id, pieces, offcut_m2, note, by_name)
  values (v_no, v_date, v_store.id, v_src.id, v_sheets, v_to, v_pieces, v_off, nullif(trim(p_head->>'note'), ''), p_head->>'by');
  insert into fg_moves (move_date, store_id, fg_item_id, qty, ref_type, ref_no, note, by_name) values
    (v_date, v_store.id, v_src.id, -v_sheets, 'CUT', v_no, 'Cut to ' || trim_scale(v_w) || ' x ' || trim_scale(v_l), p_head->>'by'),
    (v_date, v_store.id, v_to, v_pieces, 'CUT', v_no, 'Cut from ' || v_src.code, p_head->>'by');
  if v_off > 0 then
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name)
    values (v_date, v_scrap, reject_material(v_src.grade), v_off, 'CUT', v_no, 'Offcut of ' || trim_scale(v_sheets) || ' x ' || v_src.code, p_head->>'by');
  end if;
  perform check_fg(jsonb_build_array(jsonb_build_object('store', v_store.id, 'item', v_src.id)));
  perform fg_auto_reserve(array[v_to], p_head->>'by');
  return v_no;
end $$;

revoke execute on function cut_fg(jsonb) from public, anon, authenticated;
