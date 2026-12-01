-- QC forms for the last raw materials without one. Run once in the Supabase SQL Editor; safe to run again.
-- FR2 (FRA2) granule -> FR-A2 core (FM/04); CaCO3 filler / powder and desiccant master batch -> LD-A granule (FM/01).
-- Scrap and reject items are made in the plant and never come on a GRN, so they keep no form.
update materials set qc_form = case
    when category = 'GRANULE' and mat_type = 'FRA2' then 'FR_A2'
    when category = 'GRANULE' and mat_type in ('CaCO3', 'DESICCANT') then 'LD_A'
  end
 where qc_form is null and category = 'GRANULE' and mat_type in ('FRA2', 'CaCO3', 'DESICCANT');

-- Check: only scrap / reject items should be left without a form.
select category, kind, mat_type, code, name from materials where qc_form is null order by category, code;
