-- FM/09 Online / Final Inspection Report (ACP panel) on each production entry. Run once in the Supabase SQL Editor,
-- after migrate-031; safe to run again.
--
-- Two inspection formats, edited like the incoming ones (Settings → QC formats / QC checks):
--   FG_ONLINE: the timed readings taken through the shift (one row per check time, for one product of the DPR);
--   FG_FINAL:  the final tests, once per DPR.
-- Panel thickness / width / length are checked against the product's own size (ref thickness / width / length ± tol).
-- dpr_inspections: one row per reading (kind ONLINE) and at most one FINAL per DPR, results = { check code: value }.
-- The core / top coil / bottom coil batch numbers on the report come from the DPR's own batches (migrate-034).

alter table qc_checks drop constraint if exists qc_checks_ref_check;
alter table qc_checks add constraint qc_checks_ref_check check (ref in ('thickness', 'width', 'length'));

create table if not exists dpr_inspections (
  id            bigint generated always as identity primary key,
  production_id bigint not null references productions on delete cascade,
  kind          text not null default 'ONLINE' check (kind in ('ONLINE', 'FINAL')),
  reading_time  text,
  fg_item_id    bigint references fg_items,
  results       jsonb not null default '{}',
  remarks       text,
  by_name       text,
  created_at    timestamptz not null default now()
);
create index if not exists dpr_inspections_prod on dpr_inspections (production_id);
create unique index if not exists dpr_inspections_one_final on dpr_inspections (production_id) where kind = 'FINAL';
alter table dpr_inspections enable row level security;

insert into qc_forms (code, title, doc_no, issue) values
  ('FG_ONLINE', 'ONLINE/FINAL INSPECTION REPORT (ACP PANEL)', 'TAS/ACP/QC/FM/09', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026'),
  ('FG_FINAL',  'ONLINE/FINAL INSPECTION REPORT (ACP PANEL) · FINAL TESTS', 'TAS/ACP/QC/FM/09', 'Issue No. 01 · Revision No. 00 · Issue Date 01.01.2026')
on conflict (code) do nothing;

insert into qc_checks (code, form, name, method, check_type, unit, min_value, max_value, ref, ref_factor, tol, tol_pct, spec, options, ok_options) values
  ('ON-01', 'FG_ONLINE', 'Top coil thickness',              'Micrometer',     'NUMBER',    'mm',    null, null, null,        null, null, null, 'As per order', null, null),
  ('ON-02', 'FG_ONLINE', 'Bottom coil thickness',           'Micrometer',     'NUMBER',    'mm',    null, null, null,        null, null, null, 'As per order', null, null),
  ('ON-03', 'FG_ONLINE', 'Protective film brand',           'Visual',         'TEXT',      null,    null, null, null,        null, null, null, 'As per order', null, null),
  ('ON-04', 'FG_ONLINE', 'Core plastic',                    'Visual',         'CHOICE',    null,    null, null, null,        null, null, null, 'NFR / FR3 / FR2', 'NFR,FR3,FR2', null),
  ('ON-05', 'FG_ONLINE', 'Peel strength (top)',             'Peel test',      'NUMBER',    'N/mm',  null, null, null,        null, null, null, null, null, null),
  ('ON-06', 'FG_ONLINE', 'Peel strength (bottom)',          'Peel test',      'NUMBER',    'N/mm',  null, null, null,        null, null, null, null, null, null),
  ('ON-07', 'FG_ONLINE', 'Panel thickness',                 'Micrometer',     'NUMBER',    'mm',    null, null, 'thickness', null, 0.2,  null, '± 0.2 mm', null, null),
  ('ON-08', 'FG_ONLINE', 'Panel width',                     'Measuring tape', 'NUMBER',    'mm',    null, null, 'width',     null, 2,    null, '± 2 mm', null, null),
  ('ON-09', 'FG_ONLINE', 'Panel length',                    'Measuring tape', 'NUMBER',    'mm',    null, null, 'length',    null, 3,    null, '± 3 mm', null, null),
  ('ON-10', 'FG_ONLINE', 'Diagonal / right angle',          'Measuring tape', 'NUMBER',    'mm/m',  null, 5,    null,        null, null, null, '≤ 5 mm/m', null, null),
  ('ON-11', 'FG_ONLINE', 'Back side printing',              'Visual',         'PASS_FAIL', null,    null, null, null,        null, null, null, 'OK / Not OK', null, null),
  ('ON-12', 'FG_ONLINE', 'Surface appearance',              'Visual',         'PASS_FAIL', null,    null, null, null,        null, null, null, 'Flat; no dents, unevenness, linings, patches', null, null),
  ('ON-13', 'FG_ONLINE', 'Side cutting and panel bow / bending', 'Visual',    'PASS_FAIL', null,    null, null, null,        null, null, null, 'OK / Not OK', null, null),
  ('ON-14', 'FG_ONLINE', 'Adhesive film thickness',         'Micrometer',     'NUMBER',    'mm',    null, null, null,        null, null, null, null, null, null),
  ('ON-15', 'FG_ONLINE', 'Panel weight',                    'Balance',        'NUMBER',    'kg/m²', null, null, null,        null, null, null, 'Actual', null, null),
  ('FN-01', 'FG_FINAL',  'Coating thickness',               'DFT gauge',      'NUMBER',    'μm',    23,   null, null,        null, null, null, '> 30 external, > 23 internal', null, null),
  ('FN-02', 'FG_FINAL',  'Gloss deviation',                 'Gloss meter',    'NUMBER',    'GU',    null, 10,   null,        null, null, null, '≤ 10 GU', null, null),
  ('FN-03', 'FG_FINAL',  'Pencil hardness',                 'ASTM D3363',     'CHOICE',    null,    null, null, null,        null, null, null, '≥ HB', '2B,B,HB,F,H,2H,3H', 'HB,F,H,2H,3H'),
  ('FN-04', 'FG_FINAL',  'Cross cut adhesion',              'ASTM D3359',     'CHOICE',    null,    null, null, null,        null, null, null, 'Grade 1', 'Grade 0,Grade 1,Grade 2,Grade 3,Grade 4,Grade 5', 'Grade 0,Grade 1'),
  ('FN-05', 'FG_FINAL',  'Impact resistance',               'Falling weight', 'PASS_FAIL', null,    null, null, null,        null, null, null, '≥ 1 kg·100 cm, no peel-off, no crack', null, null)
on conflict (code) do nothing;
