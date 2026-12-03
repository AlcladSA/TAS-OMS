// The company's paper QC formats, cell for cell (All Quality Incoming Formats NEW.xls FM/01-08 and Finished Goods
// Inspection Report.xlsx FM/09). Printed by app/inventory/QcSheet.js; results come from the stored checks (qc_checks codes).
// A row is a list of cells for the first five columns (TESTING PROPERTIES, METHOD, UNIT, MIN. RANGE, MAX. RANGE):
// t(text, colSpan, rowSpan). res(code) = the TEST RESULTS + REMARKS cells filled from that check; remark = fixed
// REMARKS text (cross hatch Dry / Wet). blank() = an empty result + remarks pair (sample rows).
const t = (text, cs = 1, rs = 1) => ({ text, cs, rs })
const p = (text, cs = 1, rs = 1) => ({ text, cs, rs, left: true }) // TESTING PROPERTIES cell (left-aligned)
const res = (code, remark = '', rs = 1) => ({ res: code, remark, rs })
const blank = () => ({ res: null, remark: '', rs: 1 })

export const QC_COMPANY = 'TAS INTERNATIONAL MANUFACTURING COMPANY'
export const QC_ADDRESS = 'No. 0170L00022, Streat 26, Al Kharj Industrial City (MODON) PIN-16417, Riyadh, Saudi Arabia (KSA)'
const GREEN = '#c4d79b'
const BLUE = '#8db4e2'
const PHYS_GRANULE = 'Bags dry & granular, free from lumps and foreign particles (OK / Not OK)'
const PHYS_COIL = 'Dents, Scratches, surface defects, wet , packing and damage (OK / Not OK)'
const PHYS_FILM = 'Dry, free from damage (OK / Not OK)'
const GRANULE_SHAPE = 'Granular,Chips, Black, White, Opaque'

export const QC_SHEETS = {
  LD_A: {
    rev: '00', head: GREEN, spec: null,
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_GRANULE, 3), res('LDA-01')],
      [p('Color and Shape of Granules'), t('Visual'), t(GRANULE_SHAPE, 3), res('LDA-02')],
      [p('MFI'), t('D1238'), t('gm/10 min'), t('0.5'), t('2.0'), res('LDA-03')],
      [p('Ash Content'), t('D-5630'), t('%'), t('< 5', 2), res('LDA-04')],
      [p('Packing Weight (Per Bag)'), t('Visual'), t('kg/Bag'), t('As per PO', 2), res('LDA-05')],
    ],
  },
  LD_B: {
    rev: '00', head: GREEN, spec: null,
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_GRANULE, 3), res('LDB-01')],
      [p('Color and Shape of Granules'), t('Visual'), t(GRANULE_SHAPE, 3), res('LDB-02')],
      [p('MFI'), t('D1238'), t('gm/10 min'), t('>=0.3', 2), res('LDB-03')],
      [p('Ash Content'), t('D-5630'), t('%'), t('< 10', 2), res('LDB-04')],
      [p('Packing Weight (Per Bag)'), t('Visual'), t('kg/Bag'), t('As per PO', 2), res('LDB-05')],
    ],
  },
  FR_B1: {
    rev: '01', head: GREEN, spec: null,
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_GRANULE, 3), res('FB1-01')],
      [p('Color and Shape of Granules'), t('Visual'), t(GRANULE_SHAPE, 3), res('FB1-02')],
      [p('Ash Content'), t('D-5630'), t('%'), t('> 45', 2), res('FB1-03')],
      [p('Flame Test'), t('UL94'), t('P/F'), t('No fire-catching/ Self-extinguishing for 2 minutes applying flame', 2), res('FB1-04')],
      [p('Packing Weight (Per Bag)'), t('Visual'), t('kg/Bag'), t('As per PO', 2), res('FB1-05')],
    ],
  },
  FR_A2: {
    rev: '00', head: GREEN, spec: 'Specification:',
    rows: [
      [p('Physical Appearance'), t('Visual'), t('Core should be dry free from damage (ok/Not ok)', 3), res('FA2-01')],
      [p('Core Color'), t('Visual'), t('White, Green, Brown etc.', 3), res('FA2-02')],
      [p('Density', 1, 5), t('Calculation'), t('gm/cm3'), t('1.5'), t('1.9'), res('FA2-03')],
      [t('Sample'), t('Weight gm'), t('Volume cm3 (L*W*H)', 2), { head: 'Density (gm/cm3) (W/V)' }],
      [t('Sample 1'), t(''), t(''), t(''), blank()],
      [t('Sample 2'), t(''), t(''), t(''), blank()],
      [t('Sample 3'), t(''), t(''), t(''), blank()],
      [p('Width'), t('Measuring Tape'), t('mm'), t('1000'), t('1600'), res('FA2-04')],
      [p('Thickness'), t('Micrometer'), t('mm'), t('As per PO', 2), res('FA2-05')],
      [p('Ash Content'), t('D-5630'), t('%'), t('>=60', 2), res('FA2-06')],
      [p('Weight Per Square Meter (Kg)', 1, 2), t('Calculations', 1, 2), t('mm'), t('Length', 2), res('FA2-07', '', 2)],
      [t('mm'), t('Width', 2)],
    ],
  },
  TOP_COIL: {
    rev: '00', head: GREEN, spec: 'Order Specs:',
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_COIL, 3), res('TC-01')],
      [p('Paint Type and Color'), t('Visual'), t('Shade card'), t('As per PO', 2), res('TC-02')],
      [p('Paint Type'), t('From PO'), t('NA'), t('PE, HDPE, SDPE, PVDF, FEVE, PUPA', 2), res('TC-03')],
      [p('Thickness'), t('Micrometer'), t('mm'), t('Nominal +/- 0.02', 2), res('TC-04')],
      [p('Width'), t('Measuring Tape'), t('mm'), t('Nominal +/- 2.0', 2), res('TC-05')],
      [p('Alloy Grade'), t('As per PO'), t('%'), t('1100 or 3000 or 5000 series', 2), res('TC-06')],
      [p('Dry Film Thickness'), t('ASTM D 1400'), t('μm'), t('>=13 for 1 Coat\n>=25 for 2 Coat\n>=35 for 3 Coat', 2), res('TC-07')],
      [p('Pencil Hardness'), t('ASTM D3363'), t('Pencil Grade'), t('HB to 2H', 2), res('TC-08')],
      [p('T-Bend'), t('ASTM D4145'), t('T'), t('0T to 2T'), t('0T to 2T'), res('TC-09')],
      [p('Cross Hatch Adhesion', 1, 2), t('ASTM D 3359', 1, 2), t('100/ 100 sq. 1 mm gap', 1, 2), t('>=4B', 2), res('TC-10', 'Dry Adhesion')],
      [t('>=4B', 2), res('TC-11', 'Wet Adhesion')],
      [p('Impact Resistance (Falling weight)'), t('ASTM D 2794'), t('cm/Kg'), t('No cracking/Paint peel off', 2), res('TC-12')],
      [p('Gloss Deviation 60°'), t('ASTM D 523'), t('GU'), t('depending upon shade', 2), res('TC-13')],
      [p('Delta E difference against Master'), t('ASTM D2244'), t('ΔE'), t('<1 For Solid Colors\n<2 For Metallic Colors', 2), res('TC-14')],
      [p('Solvent Resistance'), t('ASTM D 5402'), t('Pass/ Fail'), t('>100 MEK DBR', 2), res('TC-15')],
      [p('Packing Weight (Per Coil)'), t('Balance'), t('Kg/Coil'), t('As per PO', 2), res('TC-16')],
    ],
  },
  BOTTOM_COIL: {
    rev: '00', head: GREEN, spec: 'Specification:',
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_COIL, 3), res('BC-01')],
      [p('Shade/Color'), t('Visual'), t('Visual'), t('Mixed paints', 2), res('BC-02')],
      [p('Paint Type'), t('From PO'), t('NA'), t('PE, HDPE, SDPE, PVDF, FEVE, PUPA', 2), res('BC-03')],
      [p('Thickness'), t('Micrometer'), t('mm'), t('Nominal +/- 0.02', 2), res('BC-04')],
      [p('Width'), t('Measuring Tape'), t('mm'), t('Nominal +/- 2.0', 2), res('BC-05')],
      [p('Alloy Grade'), t('As per PO'), t('%'), t('As per PO', 2), res('BC-06')],
      [p('T-Bend'), t('ASTM D4145'), t('T'), t('0T'), t('3T'), res('BC-07')],
      [p('Dry Film Thickness'), t('ASTM D1400'), t('μm'), t('>5', 2), res('BC-08')],
      [p('Specular Gloss 60°'), t('ASTM D 523'), t('Gloss units'), t('0 ~ 40 depending upon agreed sample', 2), res('BC-09')],
      [p('Solvent Resistance'), t('ASTM D 5402'), t('Pass/ Fail'), t('>50 MEK DBR', 2), res('BC-10')],
      [p('Packing Weight (Per Coil)'), t('Balance'), t('kg/Coil'), t('As per PO', 2), res('BC-11')],
    ],
  },
  ADHESIVE: {
    rev: '00', head: BLUE, spec: 'Specification:',
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_FILM, 3), res('AD-01')],
      [p('Thickness'), t('Micrometer'), t('Micron'), t('-10% micron of the ordered thickness'), t('+10% micron of the ordered thickness'), res('AD-02')],
      [p('Width'), t('Measuring Tape'), t('MM'), t('-10% of the ordered width'), t('+10% of the ordered width'), res('AD-03')],
      [p('Temperature Type'), t('As per PO'), t('-'), t('Low'), t('High'), res('AD-04')],
      [p('Weight per Sq.mtr'), t('Weigh Balance'), t('Gram'), t('As per sample weight of the current consignment', 2), res('AD-05')],
      [p('Weight Per Roll'), t('Weigh Balance'), t('Kg'), t('As per roll weight of the current consignment', 2), res('AD-06')],
    ],
  },
  PROTECTIVE: {
    rev: '00', head: BLUE, spec: 'Specification:',
    rows: [
      [p('Physical Appearance'), t('Visual'), t(PHYS_FILM, 3), res('PF-01')],
      [p('Width'), t('Measuring Tape'), t('mm'), t('-10% of the ordered width'), t('+10% of the ordered width'), res('PF-02')],
      [p('Thickness'), t('Micrometer'), t('Micron'), t('-10% micron of the ordered thickness'), t('+10% micron of the ordered thickness'), res('PF-03')],
      [p('Design Type'), t('Visual'), t('Printed / Plain'), t('Printed / Plain', 2), res('PF-04')],
      [p('Brand Printed On Surface'), t('Visual'), t('Brand'), t('As per PO', 2), res('PF-05')],
      [p('Weight per Sq.mtr'), t('Weigh Balance'), t('Gram'), t('As per PO', 2), res('PF-06')],
      [p('Weight Per Roll'), t('Weigh Balance'), t('Kg'), t('As per PO', 2), res('PF-07')],
    ],
  },
}

// FM/09 columns (A-Q): [header, sub-header or null, which reading values fill it]. A reading's coil thicknesses share
// column C as "top / bottom"; panel thickness has Left / Right on paper but one stored value, printed under Left.
export const FM09_COLS = [
  ['Time.', null, 'time'], ['Shade/ Model', null, 'model'], ['Top/ Bottom Coil Thickness (mm)', null, ['ON-01', 'ON-02']],
  ['Protective Film Brand', null, 'ON-03'], ['Core Plastic (NFR/FR3/FR2)', null, 'ON-04'],
  ['Peel Strength (N/mm)', 'Top', 'ON-05'], [null, 'Bottom', 'ON-06'],
  ['Panel Thickness (±0.2 mm)', 'Left', 'ON-07'], [null, 'Right', null],
  ['Panel Width (+/-2mm)', 'Actual', 'ON-08'], ['Panel Length (+/-3 mm)', 'Actual', 'ON-09'],
  ['Diagonal / Right Angle (<=5 mm/m)', null, 'ON-10'], ['Back side printing. (ok/not ok)', null, 'ON-11'],
  ['Surface appearance. (flat, dents,uneven,linings, patches etc.)', null, 'ON-12'],
  ['Side cutting and Panel bow/bending (ok/not ok)', null, 'ON-13'], ['Adhesive film thickness. (mm)', null, 'ON-14'],
  ['Panel Weight (Kg/m2)', null, 'ON-15'],
]
// Final tests band (row 19-20): [label, check code, columns spanned].
export const FM09_FINAL = [
  ['Coating Thickness (>30 external, >23 internal)', 'FN-01', 2], ['Gloss Deviation (<= 10 GU)', 'FN-02', 2],
  ['Pencil Hardness (>= HB)', 'FN-03', 3], ['Cross Cut Adhesion (Grade 1)', 'FN-04', 3],
  ['Impact Resistance (>= 1kg.100cm, no peel off no crack)', 'FN-05', 3], ['', null, 1], ['', null, 1], ['', null, 1], ['', null, 1],
]
export const FM09_ROWS = 10 // data rows on the paper form; more readings add rows
