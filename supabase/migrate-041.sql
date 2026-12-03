-- Width on the adhesive film and protective film inspection reports: tolerance ± 10 % of the ordered width
-- (was ± 2 mm). Run once in the Supabase SQL Editor; safe to run again. Thickness is already ± 10 %.
-- The same values can be changed later in Settings > QC formats (tol = fixed amount, tol_pct = percent; tol wins).

update qc_checks
   set tol = null, tol_pct = 10, spec = '± 10 % of the ordered width'
 where code in ('AD-03', 'PF-02');

-- Check: both rows should show tol empty and tol_pct 10.
-- select code, name, tol, tol_pct, spec from qc_checks where code in ('AD-02', 'AD-03', 'PF-02', 'PF-03') order by code;
