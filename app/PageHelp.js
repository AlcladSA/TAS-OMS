import { HelpBox } from './ui'
// "What is this page for" box at the top of the store and production pages: one plain sentence and, where there is
// something to do, the steps in order. Written for people who don't use computers much.
export const HELP = {
  orders: {
    icon: 'ph-list-checks',
    text: 'Create quotations, track customer orders, schedule production, dispatch goods, and invoice.',
    steps: [
      'Press New quotation to draft a quote with customer details, panel specifications and pricing',
      'The approver reviews and approves the quotation',
      'Track production and mark finished pieces ready for dispatch',
      'Press Ship to generate a Delivery Order (DO) and dispatch goods',
      'Generate a Proforma Invoice (PI) and attach the tax invoice when billed',
    ],
  },
  'rm-stock': { icon: 'ph-warehouse', text: 'How much raw material is in each store and on each production line. A red number means it is below the minimum: order more.' },
  po: {
    icon: 'ph-shopping-cart', text: 'Order raw material from a supplier.',
    steps: ['Press New PO', 'Choose the supplier, the plant and the materials', 'Press Create PO — an admin approves it', 'When the goods arrive, press GRN on the PO'],
  },
  grn: {
    icon: 'ph-truck', text: 'Use this when a supplier’s truck arrives. Goods go into stock only after they are checked.',
    steps: ['Press New GRN (or GRN on a purchase order) and choose the order', 'Type how much arrived and press Save what arrived', 'Check the goods: type what is rejected and why', 'Press Save check — the rest goes into stock'],
  },
  bom: {
    icon: 'ph-receipt', text: 'Parametric recipes and standard raw material consumption per M2 for Aluminum Composite Panels.',
    steps: ['Select or create a panel recipe (Grade, Thickness, Top & Bottom Skin)', 'Check layer consumption rates per M2 and scrap allowances', 'Use the live calculator or issue materials directly to a production line'],
  },
  issue: {
    icon: 'ph-arrows-left-right', text: 'Raw material transfers from main storage to a production line. Issues are created automatically when entering shift output (DPR) or auto-issuing for a plan.',
    steps: ['Materials are auto-issued when entering shift DPR or clicking Auto-issue on a plan', 'Use New issue only for ad-hoc manual transfers', 'The list below shows all manual and automatic issues with full audit trail'],
  },
  scrap: {
    icon: 'ph-recycle', text: 'Rejected pieces from production and QC come into the Scrap Yard by themselves, in sqm per grade. Strip them, regrind the plastic back into raw material, and sell the scrap.',
    steps: ['Strip rejects: type the sqm taken and the aluminium and plastic kg you got', 'Regrind: type the kg given and the kg got back; it goes into the RM store', 'Scrap sale: buyer, kg and rate'],
  },
  'fg-cut': {
    icon: 'ph-scissors', text: 'Cut B-grade sheets to another size. The pieces go into finished goods stock; what is left over goes to the Scrap Yard as rejected panels.',
    steps: ['Pick the B-grade sheet and how many sheets you cut', 'Type the new size and how many pieces you got', 'Choose A-grade if the cut took the mark away, then Save cut'],
  },
  adjust: {
    icon: 'ph-sliders-horizontal', text: 'Fix the stock when a count shows a difference. Use a minus sign for stock that is missing or damaged.',
    steps: ['Choose the store and write the reason', 'Choose the material and type + or − quantity', 'Press Post adjustment'],
  },
  plan: {
    icon: 'ph-factory', text: 'One production order makes one product, for one or more customer orders. Open it to issue RM, enter production and check QC.',
    steps: ['Press Create production order on a product', 'Choose the line, shift and date, and the pieces for each customer order', 'Open the order: Issue RM, then Enter production, then QC', 'Print day’s plan gives the floor that day’s sheet'],
  },
  dpr: {
    icon: 'ph-gear-six', text: 'At the end of every shift, enter what each line made.',
    steps: ['Press Enter production (or open the plan)', 'Type good and rejected pieces', 'Type the raw material really used (or press Same as BOM)', 'Press Save production — good pieces then wait to be checked'],
  },
  qc: {
    icon: 'ph-seal-check', text: 'Check new pieces before they go into the finished goods store.',
    steps: ['Press Check on a lot — its line inspection readings show at the top', 'Fill the final tests (coating, gloss, pencil, cross cut, impact)', 'Split the pieces into Pass, B-grade and Reject (they must add up), pick the reason', 'Press Save check — passed pieces go into FG stock'],
  },
  fg: { icon: 'ph-stack', text: 'Finished pieces in the store, by product and size. “Reserved” pieces are kept for an order; “Free” pieces can be given to any order.' },
  'prod-reports': { icon: 'ph-chart-line-up', text: 'How much each line made, how much was rejected, and how much raw material was used for each M2.' },
}

// missing: the page's migration has not been run yet (admin message).
export default function PageHelp({ page, missing, migration }) {
  const h = HELP[page]
  return (
    <>
      {missing && (
        <div className="banner warn mb-16">
          <i className="ph ph-warning" /><span>This part isn't set up yet: run <b>supabase/{migration}</b> in Supabase → SQL Editor.</span>
        </div>
      )}
      {h && <HelpBox id={page} icon={h.icon} text={h.text} steps={h.steps} />}
    </>
  )
}
