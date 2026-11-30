-- Rejects & scrap. Run once in the Supabase SQL Editor; safe to run again.
--
-- 1. Rejected panels are stock in the plant's Scrap Yard, one material per grade (REJ-AL4025, M2): every rejected
--    piece from a production entry (its own or its cut size) and from QC goes in by itself (trigger), in sqm.
-- 2. scrap_docs + post_scrap_doc: what happens to that stock next.
--      STRIP   rejected panels (sqm) out -> aluminium scrap + plastic waste (kg, as weighed) into the Scrap Yard.
--      REGRIND plastic waste (kg) out -> regrind (kg, as weighed) into an RM store, to be used again as core.
--      SALE    any scrap out to a buyer at a rate per unit.
--    Input minus output is the loss, shown on the page; nothing is assumed.
-- 3. Rejects already recorded before this migration are booked once, dated with their entry / QC.

-- 1. Reject materials, one per grade.
create or replace function reject_material(p_grade text) returns bigint language plpgsql as $$
declare
  v_code text := 'REJ-' || coalesce(nullif(upper(trim(p_grade)), ''), 'MIXED');
  v_id bigint;
begin
  insert into materials (code, name, category, kind, uom)
  values (v_code, 'Rejected panels ' || substr(v_code, 5), 'SCRAP', 'OTHER', 'M2')
  on conflict (code) do nothing;
  select id into v_id from materials where code = v_code;
  return v_id;
end $$;

alter table stock_moves drop constraint if exists stock_moves_ref_type_check;
alter table stock_moves add constraint stock_moves_ref_type_check
  check (ref_type in ('OPENING', 'ADJUST', 'GRN', 'ISSUE', 'USE', 'SCRAP', 'REJECT', 'STRIP', 'REGRIND', 'SALE'));

-- Line rejects when the entry is saved (cut size if given), QC rejects when QC is done. A plant with no Scrap store
-- books nothing (the DPR and QC still save).
create or replace function book_rejects() returns trigger language plpgsql as $$
declare
  v_p productions;
  v_f fg_items;
  v_store bigint;
  v_line numeric := 0;
  v_qc numeric := 0;
begin
  select * into v_p from productions where id = new.production_id;
  select * into v_f from fg_items where id = new.fg_item_id;
  select s.id into v_store from stores s join stores l on l.id = v_p.line_store_id
   where s.plant_code = l.plant_code and s.type = 'SCRAP' order by s.id limit 1;
  if v_store is null then return new; end if;
  if tg_op = 'INSERT' then
    v_line := new.rejected_qty * coalesce(new.reject_width, v_f.width, 0) * coalesce(new.reject_length, v_f.length, 0) / 1000000;
  end if;
  v_qc := (coalesce(new.qc_reject, 0) - case when tg_op = 'UPDATE' then coalesce(old.qc_reject, 0) else 0 end) * v_f.m2_per_pc;
  if round(v_line, 3) <> 0 then
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name)
    values (v_p.prod_date, v_store, reject_material(v_f.grade), round(v_line, 3), 'REJECT', v_p.dpr_no,
            'Line reject ' || trim_scale(new.rejected_qty) || ' pcs ' || v_f.code, v_p.by_name);
  end if;
  if round(v_qc, 3) <> 0 then
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name)
    values ((now() at time zone 'Asia/Riyadh')::date, v_store, reject_material(v_f.grade), round(v_qc, 3), 'REJECT', v_p.dpr_no,
            'QC reject ' || trim_scale(coalesce(new.qc_reject, 0) - case when tg_op = 'UPDATE' then coalesce(old.qc_reject, 0) else 0 end) || ' pcs ' || v_f.code, new.qc_by);
  end if;
  return new;
end $$;

drop trigger if exists production_items_rejects on production_items;
create trigger production_items_rejects after insert or update of qc_reject on production_items
  for each row execute function book_rejects();

-- 2. Strip, regrind and sale documents. Outputs are stock_moves with the same ref_no (qty > 0).
create table if not exists scrap_docs (
  id          bigint generated always as identity primary key,
  doc_no      text not null unique,
  doc_type    text not null check (doc_type in ('STRIP', 'REGRIND', 'SALE')),
  doc_date    date not null,
  store_id    bigint not null references stores,     -- the Scrap Yard it comes out of
  material_id bigint not null references materials,
  qty         numeric not null check (qty > 0),
  buyer       text,                                  -- SALE
  rate        numeric check (rate >= 0),             -- SALE, SAR per unit
  amount      numeric generated always as (round(qty * coalesce(rate, 0), 2)) stored,
  note        text,
  by_name     text,
  created_at  timestamptz not null default now()
);
create index if not exists scrap_docs_type_idx on scrap_docs (doc_type, id desc);
alter table scrap_docs enable row level security; -- no policies: only the server (service role) reads it

-- p_head: { date, store, material, qty, outs: [{ material, qty, store }], buyer, rate, note, by }
--   STRIP:   material = a REJ- material (M2); outs = scrap materials in kg, into the same Scrap Yard.
--   REGRIND: material = a scrap material in kg; outs = one non-scrap material, into an RM store of the same plant.
--   SALE:    no outs; buyer required.
create or replace function post_scrap_doc(p_type text, p_head jsonb) returns text language plpgsql as $$
declare
  v_no text;
  v_date date := (p_head->>'date')::date;
  v_store stores;
  v_mat materials;
  v_qty numeric := (p_head->>'qty')::numeric;
  v_outs jsonb := coalesce(p_head->'outs', '[]'::jsonb);
begin
  if p_type not in ('STRIP', 'REGRIND', 'SALE') then raise exception 'Unknown scrap document type.'; end if;
  select * into v_store from stores where id = (p_head->>'store')::bigint and type = 'SCRAP';
  if v_store.id is null then raise exception 'Pick the Scrap Yard it comes out of.'; end if;
  select * into v_mat from materials where id = (p_head->>'material')::bigint and category = 'SCRAP';
  if v_mat.id is null then raise exception 'Pick a scrap material to take out.'; end if;
  if not coalesce(v_qty > 0, false) then raise exception 'The quantity taken out must be above 0.'; end if;
  if exists (select 1 from jsonb_array_elements(v_outs) o where coalesce((o->>'qty')::numeric, 0) <= 0) then
    raise exception 'Every output needs a weight above 0.';
  end if;

  if p_type = 'STRIP' then
    if v_mat.code not like 'REJ-%' then raise exception 'Strip takes rejected panels (REJ- materials).'; end if;
    if jsonb_array_length(v_outs) = 0 or exists (
         select 1 from jsonb_array_elements(v_outs) o left join materials m on m.id = (o->>'material')::bigint
          where m.id is null or m.category <> 'SCRAP' or m.uom <> 'KG' or (o->>'store')::bigint is distinct from v_store.id) then
      raise exception 'Strip gives scrap in kg (aluminium, plastic) into the same Scrap Yard.';
    end if;
  elsif p_type = 'REGRIND' then
    if v_mat.uom <> 'KG' then raise exception 'Regrind takes scrap weighed in kg.'; end if;
    if jsonb_array_length(v_outs) <> 1 or exists (
         select 1 from jsonb_array_elements(v_outs) o
           left join materials m on m.id = (o->>'material')::bigint
           left join stores s on s.id = (o->>'store')::bigint
          where m.id is null or m.category = 'SCRAP' or m.uom <> 'KG' or s.type is distinct from 'RM' or s.plant_code <> v_store.plant_code) then
      raise exception 'Regrind gives one raw material in kg into an RM store of the same plant.';
    end if;
  else
    if jsonb_array_length(v_outs) > 0 then raise exception 'A sale has no outputs.'; end if;
    if nullif(trim(p_head->>'buyer'), '') is null then raise exception 'Who is buying it?'; end if;
    if not coalesce((p_head->>'rate')::numeric >= 0, false) then raise exception 'The rate must be 0 or more.'; end if;
  end if;

  perform lock_stock();
  v_no := next_inv_no(case p_type when 'STRIP' then 'STR' when 'REGRIND' then 'RGD' else 'SCS' end);
  insert into scrap_docs (doc_no, doc_type, doc_date, store_id, material_id, qty, buyer, rate, note, by_name)
  values (v_no, p_type, v_date, v_store.id, v_mat.id, v_qty, nullif(trim(p_head->>'buyer'), ''),
          case when p_type = 'SALE' then (p_head->>'rate')::numeric end, nullif(trim(p_head->>'note'), ''), p_head->>'by');
  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name)
  values (v_date, v_store.id, v_mat.id, -v_qty, p_type, v_no, nullif(trim(p_head->>'buyer'), ''), p_head->>'by');
  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name)
  select v_date, (o->>'store')::bigint, (o->>'material')::bigint, sum((o->>'qty')::numeric), p_type, v_no, p_head->>'by'
    from jsonb_array_elements(v_outs) o group by 2, 3;
  perform check_stock(jsonb_build_array(jsonb_build_object('store', v_store.id, 'material', v_mat.id)));
  return v_no;
end $$;

-- 3. Rejects recorded before this migration, booked once.
do $$
begin
  if not exists (select 1 from stock_moves where ref_type = 'REJECT') then
    insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name)
    select r.d, sc.id, reject_material(f.grade), round(r.m2, 3), 'REJECT', p.dpr_no, r.note || f.code, r.by
      from production_items i
      join productions p on p.id = i.production_id
      join fg_items f on f.id = i.fg_item_id
      join stores l on l.id = p.line_store_id
      join lateral (select s.id from stores s where s.plant_code = l.plant_code and s.type = 'SCRAP' order by s.id limit 1) sc on true
      cross join lateral (values
        (p.prod_date, i.rejected_qty * coalesce(i.reject_width, f.width, 0) * coalesce(i.reject_length, f.length, 0) / 1000000,
         'Line reject ' || trim_scale(i.rejected_qty) || ' pcs ', p.by_name),
        ((i.qc_at at time zone 'Asia/Riyadh')::date, coalesce(i.qc_reject, 0) * f.m2_per_pc,
         'QC reject ' || trim_scale(coalesce(i.qc_reject, 0)) || ' pcs ', i.qc_by)) r (d, m2, note, by)
     where round(r.m2, 3) > 0;
  end if;
end $$;

revoke execute on function reject_material(text)            from public, anon, authenticated;
revoke execute on function book_rejects()                   from public, anon, authenticated;
revoke execute on function post_scrap_doc(text, jsonb)      from public, anon, authenticated;
