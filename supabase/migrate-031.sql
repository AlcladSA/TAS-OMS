-- Raw-material QC to the company's incoming inspection formats (All Quality Incoming Formats, TAS/ACP/QC/FM/01-08).
-- Run once in the Supabase SQL Editor, after migrate-030; safe to run again.
--
-- qc_forms: one per format (doc no, title, issue line), printed as the head of each batch's inspection report.
-- materials.qc_form: which format a material is checked with (set below from kind / type / name; edit under Materials).
-- qc_checks: grouped by form now (was kind), with the format's METHOD and spec text, and two more check kinds:
--   CHOICE (pick one of options; out of spec when ok_options is set and the pick isn't in it) and ranges around the
--   material's own size: ref × ref_factor ± tol, or ± tol_pct % (e.g. film thickness 0.08 mm × 1000 = 80 µm ± 10 %).
-- The 22 starting checks of migrate-030 are replaced by the formats' checks (no GRN has been checked with them yet).

create table if not exists qc_forms (
  id         bigint generated always as identity primary key,
  code       text not null unique,
  title      text not null,
  doc_no     text,
  issue      text,
  created_at timestamptz not null default now()
);
alter table qc_forms enable row level security;

alter table materials add column if not exists qc_form text references qc_forms (code) on update cascade on delete set null;

do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'qc_checks' and column_name = 'kind') then
    alter table qc_checks drop constraint if exists qc_checks_kind_check;
    alter table qc_checks rename column kind to form;
  end if;
end $$;
alter table qc_checks add column if not exists method     text;
alter table qc_checks add column if not exists spec       text;
alter table qc_checks add column if not exists options    text;
alter table qc_checks add column if not exists ok_options text;
alter table qc_checks add column if not exists ref_factor numeric;
alter table qc_checks add column if not exists tol_pct    numeric;
alter table qc_checks drop constraint if exists qc_checks_check_type_check;
alter table qc_checks add constraint qc_checks_check_type_check check (check_type in ('NUMBER', 'PASS_FAIL', 'CHOICE', 'TEXT'));

insert into qc_forms (code, title, doc_no, issue) values
  ('LD_A',        'LD-A GRADE GRANULE INCOMING INSPECTION REPORT',        'TAS/ACP/QC/FM/01', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('LD_B',        'LD-B GRADE GRANULE INCOMING INSPECTION REPORT',        'TAS/ACP/QC/FM/02', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('FR_B1',       'FR3 CORE GRANULE INCOMING INSPECTION REPORT',          'TAS/ACP/QC/FM/03', 'Issue No. 01 · Revision No. 01 · Issue Date 01.01.2026'),
  ('FR_A2',       'FR-A2 CORE INCOMING INSPECTION REPORT',                'TAS/ACP/QC/FM/04', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('TOP_COIL',    'TOP COATED COIL INCOMING INSPECTION REPORT',           'TAS/ACP/QC/FM/05', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('BOTTOM_COIL', 'BOTTOM/MILL FINISH COIL INCOMING INSPECTION REPORT',   'TAS/ACP/QC/FM/06', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('ADHESIVE',    'ADHESIVE FILM INCOMING INSPECTION REPORT',             'TAS/ACP/QC/FM/07', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('PROTECTIVE',  'PROTECTIVE FILM INCOMING INSPECTION REPORT',           'TAS/ACP/QC/FM/08', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026')
on conflict (code) do nothing;

-- Replace migrate-030's starting checks (codes TC-/BC-/CO-/AD-/MF-/OT- 01..06) that no batch has used.
delete from qc_checks q
 where q.code in ('TC-01','TC-02','TC-03','TC-04','TC-05','TC-06','BC-01','BC-02','BC-03','CO-01','CO-02','CO-03','CO-04',
                  'AD-01','AD-02','AD-03','MF-01','MF-02','MF-03','MF-04','OT-01','OT-02')
   and q.form in ('TOP_COIL','BOTTOM_COIL','CORE','ADHESIVE','MASKING','OTHER')
   and not exists (select 1 from grn_batches b where b.results ? q.code);

insert into qc_checks (code, form, name, method, check_type, unit, min_value, max_value, ref, ref_factor, tol, tol_pct, spec, options, ok_options) values
  -- FM/01 LD-A grade granule
  ('LDA-01', 'LD_A', 'Physical appearance',          'Visual',  'PASS_FAIL', null,        null, null, null, null, null, null, 'Bags dry & granular, free from lumps and foreign particles', null, null),
  ('LDA-02', 'LD_A', 'Colour and shape of granules', 'Visual',  'CHOICE',    null,        null, null, null, null, null, null, null, 'Granular,Chips,Black,White,Opaque', null),
  ('LDA-03', 'LD_A', 'MFI',                          'D1238',   'NUMBER',    'gm/10 min', 0.5,  2,    null, null, null, null, null, null, null),
  ('LDA-04', 'LD_A', 'Ash content',                  'D-5630',  'NUMBER',    '%',         null, 5,    null, null, null, null, '< 5', null, null),
  ('LDA-05', 'LD_A', 'Packing weight (per bag)',     'Visual',  'NUMBER',    'kg/bag',    null, null, null, null, null, null, 'As per PO', null, null),
  -- FM/02 LD-B grade granule
  ('LDB-01', 'LD_B', 'Physical appearance',          'Visual',  'PASS_FAIL', null,        null, null, null, null, null, null, 'Bags dry & granular, free from lumps and foreign particles', null, null),
  ('LDB-02', 'LD_B', 'Colour and shape of granules', 'Visual',  'CHOICE',    null,        null, null, null, null, null, null, null, 'Granular,Chips,Black,White,Opaque', null),
  ('LDB-03', 'LD_B', 'MFI',                          'D1238',   'NUMBER',    'gm/10 min', 0.3,  null, null, null, null, null, '≥ 0.3', null, null),
  ('LDB-04', 'LD_B', 'Ash content',                  'D-5630',  'NUMBER',    '%',         null, 10,   null, null, null, null, '< 10', null, null),
  ('LDB-05', 'LD_B', 'Packing weight (per bag)',     'Visual',  'NUMBER',    'kg/bag',    null, null, null, null, null, null, 'As per PO', null, null),
  -- FM/03 FR3 core granule (FR B1)
  ('FB1-01', 'FR_B1', 'Physical appearance',          'Visual', 'PASS_FAIL', null,        null, null, null, null, null, null, 'Bags dry & granular, free from lumps and foreign particles', null, null),
  ('FB1-02', 'FR_B1', 'Colour and shape of granules', 'Visual', 'CHOICE',    null,        null, null, null, null, null, null, null, 'Granular,Chips,Black,White,Opaque', null),
  ('FB1-03', 'FR_B1', 'Ash content',                  'D-5630', 'NUMBER',    '%',         45,   null, null, null, null, null, '> 45', null, null),
  ('FB1-04', 'FR_B1', 'Flame test',                   'UL94',   'PASS_FAIL', null,        null, null, null, null, null, null, 'No fire-catching / self-extinguishing for 2 minutes applying flame', null, null),
  ('FB1-05', 'FR_B1', 'Packing weight (per bag)',     'Visual', 'NUMBER',    'kg/bag',    null, null, null, null, null, null, 'As per PO', null, null),
  -- FM/04 FR-A2 core
  ('FA2-01', 'FR_A2', 'Physical appearance',          'Visual',         'PASS_FAIL', null,     null, null, null, null, null, null, 'Core dry, free from damage', null, null),
  ('FA2-02', 'FR_A2', 'Core colour',                  'Visual',         'CHOICE',    null,     null, null, null, null, null, null, null, 'White,Green,Brown,Other', null),
  ('FA2-03', 'FR_A2', 'Density',                      'Calculation',    'NUMBER',    'gm/cm3', 1.5,  1.9,  null, null, null, null, 'Average of 3 samples: weight ÷ volume (L×W×H)', null, null),
  ('FA2-04', 'FR_A2', 'Width',                        'Measuring tape', 'NUMBER',    'mm',     1000, 1600, null, null, null, null, null, null, null),
  ('FA2-05', 'FR_A2', 'Thickness',                    'Micrometer',     'NUMBER',    'mm',     null, null, 'thickness', null, null, null, 'As per PO', null, null),
  ('FA2-06', 'FR_A2', 'Ash content',                  'D-5630',         'NUMBER',    '%',      60,   null, null, null, null, null, '≥ 60', null, null),
  ('FA2-07', 'FR_A2', 'Weight per square metre',      'Calculation',    'NUMBER',    'kg',     null, null, null, null, null, null, 'Sample weight ÷ (length × width)', null, null),
  -- FM/05 Top coated coil
  ('TC-01', 'TOP_COIL', 'Physical appearance',                'Visual',      'PASS_FAIL', null,           null, null, null, null, null, null, 'Dents, scratches, surface defects, wet, packing and damage', null, null),
  ('TC-02', 'TOP_COIL', 'Paint colour (shade card)',          'Visual',      'PASS_FAIL', null,           null, null, null, null, null, null, 'Matches shade card, as per PO', null, null),
  ('TC-03', 'TOP_COIL', 'Paint type',                         'From PO',     'CHOICE',    null,           null, null, null, null, null, null, null, 'PE,HDPE,SDPE,PVDF,FEVE,PUPA', null),
  ('TC-04', 'TOP_COIL', 'Thickness',                          'Micrometer',  'NUMBER',    'mm',           null, null, 'thickness', null, 0.02, null, 'Nominal ± 0.02', null, null),
  ('TC-05', 'TOP_COIL', 'Width',                              'Measuring tape', 'NUMBER', 'mm',           null, null, 'width', null, 2, null, 'Nominal ± 2.0', null, null),
  ('TC-06', 'TOP_COIL', 'Alloy grade',                        'As per PO',   'CHOICE',    null,           null, null, null, null, null, null, '1100, 3000 or 5000 series', '1100 series,3000 series,5000 series', null),
  ('TC-07', 'TOP_COIL', 'Dry film thickness',                 'ASTM D 1400', 'NUMBER',    'μm',           13,   null, null, null, null, null, '≥ 13 for 1 coat, ≥ 25 for 2 coats, ≥ 35 for 3 coats', null, null),
  ('TC-08', 'TOP_COIL', 'Pencil hardness',                    'ASTM D3363',  'CHOICE',    'pencil grade', null, null, null, null, null, null, 'HB to 2H', '2B,B,HB,F,H,2H,3H', 'HB,F,H,2H'),
  ('TC-09', 'TOP_COIL', 'T-bend',                             'ASTM D4145',  'CHOICE',    'T',            null, null, null, null, null, null, '0T to 2T', '0T,1T,2T,3T,4T', '0T,1T,2T'),
  ('TC-10', 'TOP_COIL', 'Cross hatch adhesion (dry)',         'ASTM D 3359', 'CHOICE',    null,           null, null, null, null, null, null, '≥ 4B (100/100 sq, 1 mm gap)', '5B,4B,3B,2B,1B,0B', '5B,4B'),
  ('TC-11', 'TOP_COIL', 'Cross hatch adhesion (wet)',         'ASTM D 3359', 'CHOICE',    null,           null, null, null, null, null, null, '≥ 4B (100/100 sq, 1 mm gap)', '5B,4B,3B,2B,1B,0B', '5B,4B'),
  ('TC-12', 'TOP_COIL', 'Impact resistance (falling weight)', 'ASTM D 2794', 'PASS_FAIL', 'cm/kg',        null, null, null, null, null, null, 'No cracking / paint peel-off', null, null),
  ('TC-13', 'TOP_COIL', 'Gloss deviation 60°',                'ASTM D 523',  'NUMBER',    'GU',           null, null, null, null, null, null, 'Depending upon shade', null, null),
  ('TC-14', 'TOP_COIL', 'Delta E against master',             'ASTM D2244',  'NUMBER',    'ΔE',           null, 2,    null, null, null, null, '< 1 solid colours, < 2 metallic', null, null),
  ('TC-15', 'TOP_COIL', 'Solvent resistance',                 'ASTM D 5402', 'PASS_FAIL', null,           null, null, null, null, null, null, '> 100 MEK double rubs', null, null),
  ('TC-16', 'TOP_COIL', 'Packing weight (per coil)',          'Balance',     'NUMBER',    'kg/coil',      null, null, null, null, null, null, 'As per PO', null, null),
  -- FM/06 Bottom / mill finish coil
  ('BC-01', 'BOTTOM_COIL', 'Physical appearance',       'Visual',         'PASS_FAIL', null,      null, null, null, null, null, null, 'Dents, scratches, surface defects, wet, packing and damage', null, null),
  ('BC-02', 'BOTTOM_COIL', 'Shade / colour',            'Visual',         'TEXT',      null,      null, null, null, null, null, null, 'Mixed paints', null, null),
  ('BC-03', 'BOTTOM_COIL', 'Paint type',                'From PO',        'CHOICE',    null,      null, null, null, null, null, null, null, 'PE,HDPE,SDPE,PVDF,FEVE,PUPA', null),
  ('BC-04', 'BOTTOM_COIL', 'Thickness',                 'Micrometer',     'NUMBER',    'mm',      null, null, 'thickness', null, 0.02, null, 'Nominal ± 0.02', null, null),
  ('BC-05', 'BOTTOM_COIL', 'Width',                     'Measuring tape', 'NUMBER',    'mm',      null, null, 'width', null, 2, null, 'Nominal ± 2.0', null, null),
  ('BC-06', 'BOTTOM_COIL', 'Alloy grade',               'As per PO',      'TEXT',      null,      null, null, null, null, null, null, 'As per PO', null, null),
  ('BC-07', 'BOTTOM_COIL', 'T-bend',                    'ASTM D4145',     'CHOICE',    'T',       null, null, null, null, null, null, '0T to 3T', '0T,1T,2T,3T,4T', '0T,1T,2T,3T'),
  ('BC-08', 'BOTTOM_COIL', 'Dry film thickness',        'ASTM D1400',     'NUMBER',    'μm',      5,    null, null, null, null, null, '> 5', null, null),
  ('BC-09', 'BOTTOM_COIL', 'Specular gloss 60°',        'ASTM D 523',     'NUMBER',    'GU',      0,    40,   null, null, null, null, '0 – 40, depending upon agreed sample', null, null),
  ('BC-10', 'BOTTOM_COIL', 'Solvent resistance',        'ASTM D 5402',    'PASS_FAIL', null,      null, null, null, null, null, null, '> 50 MEK double rubs', null, null),
  ('BC-11', 'BOTTOM_COIL', 'Packing weight (per coil)', 'Balance',        'NUMBER',    'kg/coil', null, null, null, null, null, null, 'As per PO', null, null),
  -- FM/07 Adhesive film (material thickness is in mm; × 1000 = μm)
  ('AD-01', 'ADHESIVE', 'Physical appearance', 'Visual',         'PASS_FAIL', null,     null, null, null, null, null, null, 'Dry, free from damage', null, null),
  ('AD-02', 'ADHESIVE', 'Thickness',           'Micrometer',     'NUMBER',    'μm',     null, null, 'thickness', 1000, null, 10, '± 10 % of the ordered thickness', null, null),
  ('AD-03', 'ADHESIVE', 'Width',               'Measuring tape', 'NUMBER',    'mm',     null, null, 'width', null, 2, null, '± 2 mm of the ordered width', null, null),
  ('AD-04', 'ADHESIVE', 'Temperature type',    'As per PO',      'CHOICE',    null,     null, null, null, null, null, null, null, 'Low,High', null),
  ('AD-05', 'ADHESIVE', 'Weight per sq. metre', 'Weigh balance', 'NUMBER',    'g',      null, null, null, null, null, null, 'As per sample weight of the consignment', null, null),
  ('AD-06', 'ADHESIVE', 'Weight per roll',     'Weigh balance',  'NUMBER',    'kg',     null, null, null, null, null, null, 'As per roll weight of the consignment', null, null),
  -- FM/08 Protective film
  ('PF-01', 'PROTECTIVE', 'Physical appearance',      'Visual',         'PASS_FAIL', null,  null, null, null, null, null, null, 'Dry, free from damage', null, null),
  ('PF-02', 'PROTECTIVE', 'Width',                    'Measuring tape', 'NUMBER',    'mm',  null, null, 'width', null, 2, null, '± 2 mm of the ordered width', null, null),
  ('PF-03', 'PROTECTIVE', 'Thickness',                'Micrometer',     'NUMBER',    'μm',  null, null, 'thickness', 1000, null, 10, '± 10 % of the ordered thickness', null, null),
  ('PF-04', 'PROTECTIVE', 'Design type',              'Visual',         'CHOICE',    null,  null, null, null, null, null, null, null, 'Printed,Plain', null),
  ('PF-05', 'PROTECTIVE', 'Brand printed on surface', 'Visual',         'TEXT',      null,  null, null, null, null, null, null, 'As per PO', null, null),
  ('PF-06', 'PROTECTIVE', 'Weight per sq. metre',     'Weigh balance',  'NUMBER',    'g',   null, null, null, null, null, null, 'As per PO', null, null),
  ('PF-07', 'PROTECTIVE', 'Weight per roll',          'Weigh balance',  'NUMBER',    'kg',  null, null, null, null, null, null, 'As per PO', null, null)
on conflict (code) do nothing;

-- Batches are assigned, not only added: a delivery can belong to a batch received before, so the same batch no can
-- sit on several GRN lines (of the same material). New batches still get B-<GRN no>-NN.
alter table grn_batches drop constraint if exists grn_batches_batch_no_key;
create index if not exists grn_batches_no on grn_batches (batch_no);

-- p_lines: [{ id (grn item), batches: [{ batch_no ('' = new), supplier_batch, qty, rejected, reason, results }] }]
create or replace function qc_grn_batches(p_grn bigint, p_lines jsonb, p_by text) returns text language plpgsql as $$
declare
  v_g grns;
  v_bad text;
  v_seq int := 0;
  v_no text;
  v_mat bigint;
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
    select material_id into v_mat from grn_items where id = (l->>'id')::bigint and grn_id = p_grn;
    if v_mat is null then raise exception 'A line of this GRN is missing.'; end if;
    for b in select value from jsonb_array_elements(l->'batches') loop
      v_no := nullif(trim(b->>'batch_no'), '');
      if v_no is null then
        v_seq := v_seq + 1;
        v_no := 'B' || substr(v_g.grn_no, 4) || '-' || lpad(v_seq::text, 2, '0');
      elsif not exists (select 1 from grn_batches g join grn_items i on i.id = g.grn_item_id
                         where g.batch_no = v_no and i.material_id = v_mat) then
        raise exception 'Batch % is not a batch of this material.', v_no;
      end if;
      insert into grn_batches (grn_item_id, batch_no, supplier_batch, qty, rejected_qty, reason, results)
      values ((l->>'id')::bigint, v_no, nullif(b->>'supplier_batch', ''), (b->>'qty')::numeric,
              coalesce((b->>'rejected')::numeric, 0), nullif(b->>'reason', ''), coalesce(b->'results', '{}'));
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

-- Which format each material is checked with (only where not set yet). LDPE granule "-B" is B grade, the rest A grade.
update materials set qc_form = case
    when kind = 'TOP_COIL' then 'TOP_COIL'
    when kind = 'BOTTOM_COIL' then 'BOTTOM_COIL'
    when kind = 'ADHESIVE' then 'ADHESIVE'
    when kind = 'MASKING' then 'PROTECTIVE'
    when category = 'RM' and kind = 'CORE' and mat_type = 'FRA2' then 'FR_A2'
    when category = 'GRANULE' and mat_type = 'FRB1' then 'FR_B1'
    when category = 'GRANULE' and mat_type = 'PE' and name ~* '-B$' then 'LD_B'
    when category = 'GRANULE' and mat_type = 'PE' then 'LD_A'
  end
 where qc_form is null;
