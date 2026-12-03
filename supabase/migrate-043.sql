-- Batch-wise opening stock. Run once in the Supabase SQL Editor, after migrate-032; safe to run again.
--
-- RM: an adjustment line may name its batch ({..., "batch": "B-1024"}); without one the stock_move_batch rule still
--     names it after the document (OPENING for opening stock), as before.
-- FG: fg_moves gets a batch_no, and the FG opening / adjustment lines may name one too. FG stock is not split by
--     batch anywhere else yet; the batch is recorded on the movement.

create or replace function post_adjustment(p_type text, p_date date, p_lines jsonb, p_by text) returns text language plpgsql as $$
declare
  v_no text;
  v_mat text;
begin
  if p_type not in ('OPENING', 'ADJUST') then raise exception 'Unknown adjustment type.'; end if;
  perform lock_stock();
  if p_type = 'OPENING' then
    select m.code into v_mat
      from jsonb_array_elements(p_lines) l
      join stock_moves v on v.store_id = (l->>'store')::bigint and v.material_id = (l->>'material')::bigint
      join materials m on m.id = v.material_id
     limit 1;
    if v_mat is not null then raise exception '% already has stock in that store: use an adjustment instead.', v_mat; end if;
  end if;
  v_no := next_inv_no(case p_type when 'OPENING' then 'OPN' else 'ADJ' end);
  insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, note, by_name, batch_no)
  select p_date, (l->>'store')::bigint, (l->>'material')::bigint, (l->>'qty')::numeric, p_type, v_no, nullif(l->>'note', ''), p_by,
         nullif(upper(trim(l->>'batch')), '')
    from jsonb_array_elements(p_lines) l;
  perform check_stock(p_lines);
  return v_no;
end $$;

alter table fg_moves add column if not exists batch_no text;

create or replace function post_fg_adjustment(p_type text, p_date date, p_lines jsonb, p_by text) returns text language plpgsql as $$
declare
  v_no text;
  v_code text;
  v_lines jsonb;
begin
  if p_type not in ('OPENING', 'ADJUST') then raise exception 'Unknown adjustment type.'; end if;
  perform lock_stock();
  select jsonb_agg(l || jsonb_build_object('item', coalesce((l->>'item')::bigint, fg_item_for(l->>'brand', l->>'grade', l->>'color_code',
           l->>'color_name', l->>'core', (l->>'skin')::numeric, (l->>'width')::numeric, (l->>'length')::numeric, (l->>'thickness')::numeric))))
    into v_lines from jsonb_array_elements(p_lines) l;
  if exists (select 1 from jsonb_array_elements(v_lines) l left join stores s on s.id = (l->>'store')::bigint where s.type is distinct from 'FG') then
    raise exception 'FG stock can only be in an FG store.';
  end if;
  if p_type = 'OPENING' then
    select f.code into v_code from jsonb_array_elements(v_lines) l
      join fg_moves v on v.store_id = (l->>'store')::bigint and v.fg_item_id = (l->>'item')::bigint
      join fg_items f on f.id = v.fg_item_id limit 1;
    if v_code is not null then raise exception '% already has FG stock in that store: use an adjustment instead.', v_code; end if;
  end if;
  v_no := next_inv_no(case p_type when 'OPENING' then 'FGO' else 'FGA' end);
  insert into fg_moves (move_date, store_id, fg_item_id, qty, ref_type, ref_no, note, by_name, batch_no)
  select p_date, (l->>'store')::bigint, (l->>'item')::bigint, (l->>'qty')::numeric, p_type, v_no, nullif(l->>'note', ''), p_by,
         nullif(upper(trim(l->>'batch')), '')
    from jsonb_array_elements(v_lines) l;
  perform check_fg((select jsonb_agg(jsonb_build_object('store', l->>'store', 'item', l->>'item')) from jsonb_array_elements(v_lines) l));
  perform fg_auto_reserve((select array_agg(distinct (l->>'item')::bigint) from jsonb_array_elements(v_lines) l where (l->>'qty')::numeric > 0), p_by);
  return v_no;
end $$;

revoke execute on function post_adjustment(text, date, jsonb, text)     from public, anon, authenticated;
revoke execute on function post_fg_adjustment(text, date, jsonb, text)  from public, anon, authenticated;
