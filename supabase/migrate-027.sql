-- Item Master: add the aluminium skins the FG catalog uses (0.18, 0.24, 0.38, 0.45). Without them a quotation refuses
-- ~3,800 of the catalog's products ("is not a valid skin"). Run once in the Supabase SQL Editor; safe to run again.
insert into item_lists (list, value)
select distinct 'skin', trim_scale(skin)::text from fg_items where skin is not null
on conflict (list, value) do nothing;

-- Check: every skin in the catalog is now in the list.
select trim_scale(skin)::text as skin, count(*) as products,
       exists (select 1 from item_lists l where l.list = 'skin' and l.value = trim_scale(f.skin)::text) as in_item_master
  from fg_items f where skin is not null group by 1, 3 order by 1;
