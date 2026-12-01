-- Raw-material QC checklists and batch numbers on GRNs. Run once in the Supabase SQL Editor; safe to run again.
--
-- qc_checks: what to check on arrival, per material kind (materials.kind: TOP_COIL, BOTTOM_COIL, CORE, ADHESIVE,
--   MASKING, OTHER). NUMBER checks have a range (min_value..max_value, or the material's own thickness / width ± tol);
--   PASS_FAIL checks are a tick; TEXT is a note. Edited under Settings → QC checks. Out of range only warns: the
--   inspector still decides what to reject.
-- grn_batches: at QC each GRN line is split into batch rows (a coil, a pallet, a lot), each with its own batch no
--   (B-2026-005-01, from the GRN no), the supplier's batch / coil no, its quantity, what was rejected and why, and the
--   check results ({ check code: value }). Stock stays per material; the batch is recorded and printed.

create table if not exists qc_checks (
  id         bigint generated always as identity primary key,
  code       text not null unique,
  kind       text not null check (kind in ('TOP_COIL', 'BOTTOM_COIL', 'CORE', 'ADHESIVE', 'MASKING', 'OTHER')),
  name       text not null,
  check_type text not null default 'NUMBER' check (check_type in ('NUMBER', 'PASS_FAIL', 'TEXT')),
  unit       text,
  min_value  numeric,
  max_value  numeric,
  ref        text check (ref in ('thickness', 'width')),
  tol        numeric check (tol >= 0),
  created_at timestamptz not null default now()
);

create table if not exists grn_batches (
  id             bigint generated always as identity primary key,
  grn_item_id    bigint not null references grn_items on delete cascade,
  batch_no       text not null unique,
  supplier_batch text,
  qty            numeric not null check (qty > 0),
  rejected_qty   numeric not null default 0,
  reason         text,
  results        jsonb not null default '{}',
  created_at     timestamptz not null default now(),
  check (rejected_qty >= 0 and rejected_qty <= qty)
);
create index if not exists grn_batches_item on grn_batches (grn_item_id);

alter table qc_checks   enable row level security;
alter table grn_batches enable row level security;

-- Starting checklists (edit or delete them under Settings → QC checks).
insert into qc_checks (code, kind, name, check_type, unit, min_value, max_value, ref, tol) values
  ('TC-01', 'TOP_COIL',    'Thickness',               'NUMBER',    'mm',       null, null, 'thickness', 0.02),
  ('TC-02', 'TOP_COIL',    'Width',                   'NUMBER',    'mm',       null, null, 'width',     2),
  ('TC-03', 'TOP_COIL',    'Coating thickness',       'NUMBER',    'µm',       16,   null, null,        null),
  ('TC-04', 'TOP_COIL',    'Colour matches panel',    'PASS_FAIL', null,       null, null, null,        null),
  ('TC-05', 'TOP_COIL',    'Gloss',                   'NUMBER',    'GU',       null, null, null,        null),
  ('TC-06', 'TOP_COIL',    'Surface (dents, scratches)', 'PASS_FAIL', null,    null, null, null,        null),
  ('BC-01', 'BOTTOM_COIL', 'Thickness',               'NUMBER',    'mm',       null, null, 'thickness', 0.02),
  ('BC-02', 'BOTTOM_COIL', 'Width',                   'NUMBER',    'mm',       null, null, 'width',     2),
  ('BC-03', 'BOTTOM_COIL', 'Surface',                 'PASS_FAIL', null,       null, null, null,        null),
  ('CO-01', 'CORE',        'Melt flow index',         'NUMBER',    'g/10 min', null, null, null,        null),
  ('CO-02', 'CORE',        'Moisture',                'NUMBER',    '%',        null, 0.1,  null,        null),
  ('CO-03', 'CORE',        'No contamination',        'PASS_FAIL', null,       null, null, null,        null),
  ('CO-04', 'CORE',        'Certificate (COA / fire)', 'PASS_FAIL', null,      null, null, null,        null),
  ('AD-01', 'ADHESIVE',    'Film thickness',          'NUMBER',    'µm',       null, null, null,        null),
  ('AD-02', 'ADHESIVE',    'Width',                   'NUMBER',    'mm',       null, null, 'width',     2),
  ('AD-03', 'ADHESIVE',    'Peel strength',           'NUMBER',    'N/25 mm',  null, null, null,        null),
  ('MF-01', 'MASKING',     'Film thickness',          'NUMBER',    'µm',       null, null, null,        null),
  ('MF-02', 'MASKING',     'Width',                   'NUMBER',    'mm',       null, null, 'width',     2),
  ('MF-03', 'MASKING',     'Adhesion level right',    'PASS_FAIL', null,       null, null, null,        null),
  ('MF-04', 'MASKING',     'Print clear',             'PASS_FAIL', null,       null, null, null,        null),
  ('OT-01', 'OTHER',       'Certificate of analysis', 'PASS_FAIL', null,       null, null, null,        null),
  ('OT-02', 'OTHER',       'Packing intact',          'PASS_FAIL', null,       null, null, null,        null)
on conflict (code) do nothing;

-- QC with batch rows. p_lines: [{ id (grn item), batches: [{ supplier_batch, qty, rejected, reason, results }] }].
-- Each line's batch quantities must add up to what was received; the line's rejected quantity is the sum of its
-- batches', and qc_grn (migrate-015) then does the rest: stock in, PO pending back, GRN done.
create or replace function qc_grn_batches(p_grn bigint, p_lines jsonb, p_by text) returns text language plpgsql as $$
declare
  v_g grns;
  v_bad text;
  v_seq int := 0;
  l jsonb;
  b jsonb;
begin
  select * into v_g from grns where id = p_grn for update;
  if v_g.status is distinct from 'QC_PENDING' then raise exception 'This GRN has already been through QC.'; end if;
  select m.name into v_bad
    from grn_items i join materials m on m.id = i.material_id
    left join jsonb_array_elements(p_lines) x on (x->>'id')::bigint = i.id
   where i.grn_id = p_grn
     and abs(i.qty - coalesce((select sum((y->>'qty')::numeric) from jsonb_array_elements(x->'batches') y), 0)) > 0.0005
   limit 1;
  if v_bad is not null then raise exception 'The batch quantities of % must add up to what was received.', v_bad; end if;

  for l in select value from jsonb_array_elements(p_lines) order by (value->>'id')::bigint loop
    for b in select value from jsonb_array_elements(l->'batches') loop
      v_seq := v_seq + 1;
      insert into grn_batches (grn_item_id, batch_no, supplier_batch, qty, rejected_qty, reason, results)
      values ((l->>'id')::bigint, 'B' || substr(v_g.grn_no, 4) || '-' || lpad(v_seq::text, 2, '0'),
              nullif(b->>'supplier_batch', ''), (b->>'qty')::numeric, coalesce((b->>'rejected')::numeric, 0),
              nullif(b->>'reason', ''), coalesce(b->'results', '{}'));
    end loop;
  end loop;

  return qc_grn(p_grn, (
    select jsonb_agg(jsonb_build_object(
             'id', x->>'id',
             'rejected', (select coalesce(sum((y->>'rejected')::numeric), 0) from jsonb_array_elements(x->'batches') y),
             'remarks', (select string_agg(y->>'reason', '; ') from jsonb_array_elements(x->'batches') y where coalesce(y->>'reason', '') <> '')))
      from jsonb_array_elements(p_lines) x), p_by);
end $$;
revoke execute on function qc_grn_batches(bigint, jsonb, text) from public, anon, authenticated;
