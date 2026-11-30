-- B-grade order lines. Run once in the Supabase SQL Editor; safe to run again.
--
-- QC puts B-grade pieces into the FG store as the product's "-B" item, but an order line always pointed at the normal
-- item, so B-grade stock could never be sold. A line can now be B-grade: it points at the "-B" item, so marking it
-- ready and the DO take B-grade stock, and it is never sent to production (B-grade isn't made on purpose).

alter table order_items add column if not exists b_grade boolean not null default false;

create or replace function order_item_fg() returns trigger language plpgsql as $$
begin
  new.fg_item_id := fg_item_for(new.brand, new.grade, new.color_code, new.color_name, new.core, new.skin, new.width, new.length,
                                new.thickness, coalesce(new.b_grade, false));
  return new;
end $$;

drop trigger if exists order_items_fg on order_items;
create trigger order_items_fg before insert or update of brand, grade, color_code, core, skin, width, length, thickness, b_grade
  on order_items for each row execute function order_item_fg();

revoke execute on function order_item_fg() from public, anon, authenticated;
