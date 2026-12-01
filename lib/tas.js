// Company settings, roles and the quotation maths. Safe to import from client components.

export const COMPANY = {
  NAME: 'TAS INTERNATIONAL MANUFACTURING COMPANY',
  ADDRESS: 'Building No: 4252, Secondary No: 8797, Po Box No: 16417, Street Name: Al Dilam 395, Street No: 26, City: Al Kharj Industrial City',
  HELPLINE: '+966 53 246 4444',
  EMAIL: 'info@alclad.com.sa',
  CR_NO: '7040692464',
  VAT_NO: '312358533600003',
  BANK_NAME: 'Alinma bank',
  SWIFT: 'INMASARIXXX',
  BANK_ACC: '68 2057 6816 8000',
  IBAN: 'SA9505000068205768168000',
  BANK_ACC_USD: '84 0057 6816 8001',
  IBAN_USD: 'SA7805000084005768168001',
}
export const VAT_RATE = 0.15

// Bank accounts printed on quotes / PIs (Settings → Bank Accounts): { bank, swift, currency, acc, iban }.
// Until the list is first saved, the company's single-bank SAR and USD fields make it up.
export function bankAccountsOf(s) {
  if (Array.isArray(s?.bank_accounts)) return s.bank_accounts
  const c = s?.company || COMPANY
  return [
    c.BANK_ACC && { bank: c.BANK_NAME || '', swift: c.SWIFT || '', currency: 'SAR', acc: c.BANK_ACC, iban: c.IBAN || '' },
    c.BANK_ACC_USD && { bank: c.BANK_NAME || '', swift: c.SWIFT || '', currency: 'USD', acc: c.BANK_ACC_USD, iban: c.IBAN_USD || '' },
  ].filter(Boolean)
}
const BANK_KEYS = ['bank', 'swift', 'currency', 'acc', 'iban']
// The Bank Accounts form's JSON -> clean rows (rows with no account no and no IBAN dropped), or null if unreadable.
export function parseBankAccounts(json) {
  let list
  try { list = JSON.parse(json || '[]') } catch { return null }
  if (!Array.isArray(list)) return null
  return list
    .map((b) => Object.fromEntries(BANK_KEYS.map((k) => [k, String(b?.[k] ?? '').trim().slice(0, 80)])))
    .map((b) => ({ ...b, currency: b.currency.toUpperCase() || 'SAR', iban: b.iban.replace(/\s+/g, '').toUpperCase(), swift: b.swift.toUpperCase() }))
    .filter((b) => b.acc || b.iban)
}

export const ROLES = ['admin', 'manager', 'sales', 'approver', 'operations', 'accounts', 'plant']
// Plant status of an order line until it is dispatched; Coil N/A carries the date the coil is expected.
// "Ready" is not a status the plant picks: it is the Mark ready quantity (the database still stores
// 'Ready for Dispatch' on lines with ready pieces, shown as In production).
export const PRODUCTION = ['Pending', 'Under Production', 'Coil N/A']
export const prodStatus = (s) => (s === 'Ready for Dispatch' ? 'Under Production' : s || 'Pending')
const PROD_LABEL = { Pending: 'Pending', 'Under Production': 'In production', 'Coil N/A': 'Waiting for coil' }
export const prodLabel = (s) => PROD_LABEL[prodStatus(s)] || s

// Admin can do everything; anyone else needs one of the listed roles.
// Admin can do everything. Manager can do every workflow step (sales, approval, DO, PI, plant) but nothing
// admin-only: requireRole('admin') and the role === 'admin' checks (settings, masters, users, edit / delete
// orders, reports, activity log) stay closed to them.
export const can = (me, ...roles) =>
  me.role === 'admin' || (me.role === 'manager' && !(roles.length === 1 && roles[0] === 'admin')) || roles.includes(me.role)

// Inventory (migrate-015). GRANULE stores / materials are kept for the granules plant later.
export const STORE_TYPES = ['RM', 'WIP', 'FG', 'SCRAP', 'GRANULE']
export const MATERIAL_CATEGORIES = ['RM', 'CONSUMABLE', 'GRANULE', 'SCRAP']
export const PO_STATUS = { PENDING: ['Pending approval', 'b-warn'], APPROVED: ['Approved', 'b-ok'], ON_HOLD: ['On hold', 'b-org'], REJECTED: ['Rejected', 'b-bad'], CLOSED: ['Closed', 'b-none'] }
// Quantities as people read them: up to 3 decimals (kg), no trailing zeros.
export const qty = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 }))
export const storeLabel = (s) => (s ? `${s.name} (${s.plant_code})` : '')

// Admin master screens: table -> editable columns.
export const MASTERS = {
  customers: {
    title: 'Customers', icon: 'ph-buildings', search: 'name', required: ['code', 'name'],
    // salesperson_id (assigned salesperson) is edited separately, as a pick-list
    cols: ['code', 'name', 'type', 'country', 'address', 'cr_no', 'vat_no', 'mobile', 'email', 'credit_limit'],
    // listCols: the table shows these so it fits the screen; the edit dialog and CSV keep every column.
    listCols: ['code', 'name', 'type', 'address', 'vat_no', 'mobile', 'credit_limit'],
    numbers: ['credit_limit'],
  },
  // Inventory masters. options = fixed pick-lists; refs = pick-list of another master's codes.
  plants: { title: 'Plants', icon: 'ph-factory', search: 'name', required: ['code', 'name'], cols: ['code', 'name', 'address'] },
  stores: {
    title: 'Stores', icon: 'ph-warehouse', search: 'name', required: ['plant_code', 'code', 'name', 'type'],
    cols: ['plant_code', 'code', 'name', 'type'], refs: { plant_code: 'plants' }, options: { type: STORE_TYPES },
    labels: { type: { RM: 'Raw material store', WIP: 'Production line', FG: 'Finished goods store', SCRAP: 'Scrap store', GRANULE: 'Granules store' } },
  },
  materials: {
    title: 'Materials', icon: 'ph-package', search: 'name', required: ['code', 'name', 'category', 'uom'],
    // qc_form: which incoming inspection format GRN QC uses for it (migrate-031).
    cols: ['code', 'name', 'category', 'kind', 'mat_type', 'color_code', 'thickness', 'width', 'uom', 'cost_price', 'min_level', 'max_level', 'qc_form'],
    listCols: ['code', 'name', 'category', 'kind', 'thickness', 'width', 'uom', 'cost_price', 'min_level', 'max_level'],
    numbers: ['thickness', 'width', 'cost_price', 'min_level', 'max_level'],
    refs: { qc_form: 'qc_forms' },
    options: {
      category: MATERIAL_CATEGORIES,
      kind: ['TOP_COIL', 'BOTTOM_COIL', 'CORE', 'ADHESIVE', 'MASKING', 'OTHER'],
      mat_type: ['PE', 'SDPE', 'PVDF'],
    },
    defaults: { category: 'RM', uom: 'KG', cost_price: 0 },
  },
  vendors: { title: 'Vendors', icon: 'ph-truck', search: 'name', required: ['code', 'name'], cols: ['code', 'name', 'vat_no', 'mobile', 'email', 'address'] },
  // Incoming inspection formats (migrate-031): TAS/ACP/QC/FM/01..08, the head of each batch's printed report.
  qc_forms: {
    title: 'QC formats', icon: 'ph-clipboard-text', search: 'title', required: ['code', 'title'],
    cols: ['code', 'title', 'doc_no', 'issue'],
  },
  // What GRN QC checks on arrival, per format (migrate-030 / 031), in code order. NUMBER: range min..max, or the
  // material's thickness / width × ref_factor ± tol (or ± tol_pct %); CHOICE: one of options, out of spec when not
  // in ok_options (if set); spec: the format's wording. Out of spec only warns.
  qc_checks: {
    title: 'QC checks', icon: 'ph-list-checks', search: 'name', required: ['code', 'form', 'name', 'check_type'],
    cols: ['code', 'form', 'name', 'method', 'check_type', 'unit', 'min_value', 'max_value', 'ref', 'ref_factor', 'tol', 'tol_pct', 'spec', 'options', 'ok_options'],
    listCols: ['code', 'form', 'name', 'method', 'check_type', 'unit', 'min_value', 'max_value', 'spec'],
    numbers: ['min_value', 'max_value', 'ref_factor', 'tol', 'tol_pct'],
    refs: { form: 'qc_forms' },
    options: { check_type: ['NUMBER', 'PASS_FAIL', 'CHOICE', 'TEXT'], ref: ['thickness', 'width'] },
    labels: {
      check_type: { NUMBER: 'Number (with range)', PASS_FAIL: 'Pass / fail', CHOICE: 'Pick from a list', TEXT: 'Note' },
      ref: { thickness: "Material's thickness", width: "Material's width" },
    },
    defaults: { check_type: 'NUMBER' },
  },
}

// Item master = one list per column, like the Google Sheet (item_lists, migrate-010). A quote line
// picks one value from each; the combination and its description exist only on the order.
// header = column name in the CSV template / export; colour carries a second column for its name.
export const ITEM_LISTS = [
  { key: 'brand', label: 'Brand', header: 'Brand' },
  { key: 'color', label: 'Color', header: 'Color Code', nameHeader: 'Color Name' },
  { key: 'grade', label: 'Grade', header: 'Grade' },
  { key: 'core', label: 'Core', header: 'Core' },
  { key: 'skin', label: 'Al Skin Thickness', header: 'Al Skin Thickness', number: true },
  { key: 'width', label: 'Width', header: 'Width', number: true },
  { key: 'length', label: 'Length', header: 'Length', number: true },
  { key: 'thickness', label: 'Thickness', header: 'Thickness', number: true },
  { key: 'uom', label: 'UoM', header: 'UoM' },
]

// Master column name -> header / label text: 'vat_no' -> 'VAT No'.
export const colLabel = (c) => c.replace(/_/g, ' ').replace(/\b\w/g, (x) => x.toUpperCase()).replace(/\b(Cr|Vat|Uom)\b/g, (x) => x.toUpperCase())

export const round2 =(n) => Math.round((Number(n) || 0) * 100) / 100

// Panel area: width (mm) x length (mm) x pieces.
export const calcM2 = (w, l, qty) => (w > 0 && l > 0 && qty > 0 ? round2((w * l * qty) / 1e6) : 0)

// Priced per M2 when the size is known, otherwise per piece.
export const lineTotal = (m2, qty, price) => round2((m2 > 0 ? m2 : qty) * price)

// rate: the order's own vat_rate (orders keep the rate they were quoted with).
export function totals(lines, transport, rate = VAT_RATE) {
  const subtotal = round2(lines.reduce((s, l) => s + (Number(l.total) || 0), 0))
  const trans = round2(transport)
  const vat = round2((subtotal + trans) * (Number(rate ?? VAT_RATE)))
  return { subtotal, transport: trans, vat, total: round2(subtotal + trans + vat) }
}

// Standard format: BRAND-GRADE-COLOR-CORE-W*L*T mm COLOR_NAME
export const describe = (l) => {
  if (!l) return ''
  if (typeof l === 'string') return l
  const base = [l.brand, l.grade, l.color_code, l.core].filter(Boolean).join('-')
  const dim = l.width && l.length && l.thickness
    ? `${l.width}*${l.length}*${l.thickness} mm`
    : (l.width && l.length ? `${l.width}*${l.length} mm` : (l.width ? `${l.width} mm` : ''))
  const spec = base ? (dim ? `${base}-${dim}` : base) : (dim || '')
  const color = (l.color_name || l.color || '').trim()
  if (!spec) return color || l.description || ''
  return `${color ? `${spec} ${color}` : spec}${l.b_grade ? ' (B-grade)' : ''}`
}

// After the DO the plant dispatches each line, in parts if needed: delivered_qty is the DO qty,
// dispatched_qty what has gone out. orders.dispatch_status holds the same for the whole order.
export const DISPATCH = {
  PENDING: ['Awaiting dispatch', 'b-none'],
  PARTIAL: ['Partly dispatched', 'b-info'],
  DISPATCHED: ['Dispatched', 'b-ok'],
  SHORT_CLOSED: ['Short closed', 'b-org'],
}
// Order status as people read it (the database keeps the upper-case words).
export const STATUS = { PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled' }
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export function dispatchStatus(it) {
  const done = Number(it.dispatched_qty) || 0
  return done <= 0 ? 'PENDING' : done < (Number(it.delivered_qty) || 0) ? 'PARTIAL' : 'DISPATCHED'
}
// Pieces of a line still to dispatch, and pieces the plant marked ready (older rows kept it in delivered_qty).
export const balanceOf = (it) => Math.max(0, Number(it.qty) - (Number(it.dispatched_qty) || 0))
export const readyOf = (it) => Number(it.ready_qty != null ? it.ready_qty : (it.delivered_qty || 0))
export const dispatchOpen = (o) => o.status === 'APPROVED' && !['SHORT_CLOSED', 'DISPATCHED'].includes(o.dispatch_status)

// The part of an order that the documents menu and the action dialogs (client components, dialogs built when
// opened) read: the lines only while an action needs them (approval total, lines ready for a DO), batch lines only
// for a DO still waiting for its PI. Keeps a list row or the order dialog from sending every column of every line.
export const actionData = (o) => ({
  id: o.id, quote_no: o.quote_no, customer_name: o.customer_name, status: o.status, dispatch_status: o.dispatch_status,
  doc_no: o.doc_no, do_date: o.do_date, pi_date: o.pi_date, tax_invoice_path: o.tax_invoice_path, transport: o.transport, vat_rate: o.vat_rate,
  items: o.status === 'PENDING' ? o.items.map(({ total }) => ({ total }))
    : o.status === 'APPROVED' ? o.items.filter((it) => readyOf(it) > 0 && balanceOf(it) > 0)
      .map(({ id, item_no, description, qty, ready_qty, delivered_qty, dispatched_qty }) => ({ id, item_no, description, qty, ready_qty, delivered_qty, dispatched_qty }))
    : [],
  batches: (o.batches || []).map((b) => ({
    id: b.id, batch_no: b.batch_no, do_no: b.do_no, pi_no: b.pi_no, do_date: b.do_date, pi_date: b.pi_date, tax_invoice_path: b.tax_invoice_path,
    // Payments (attachPayments in lib/server.js): the PI's total and what has come in against it.
    ...(b.pi_no && { inv_total: invoiceTotal(b, o), paid: b.paid ?? null }),
    items: b.pi_no && b.pi_date ? [] : (b.items || []).map((bi) => ({ id: bi.id, do_qty: bi.do_qty, order_item: { description: bi.order_item?.description, price: bi.order_item?.price } })),
  })),
})

export const vatPct = (rate) => `${round2(Number(rate ?? VAT_RATE) * 100)}%`

// Payments received against each PI (migrate-023). invoiceTotal is the printed PI's total (Doc.js): its lines, or
// m2 × price when a line has none, + transport (the batch's, else the order's), VAT at the order's rate.
// batch_invoice_total() in SQL works it out the same way and is the one that refuses overpayment.
export const PAY_METHODS = ['Bank transfer', 'Cash', 'Cheque', 'Card', 'Other']
export const invoiceTotal = (b, o) => totals(
  (b.items || []).map((bi) => ({ total: bi.invoiced_total ?? Number(bi.invoiced_m2 ?? bi.do_m2) * Number(bi.invoiced_price ?? bi.order_item?.price ?? 0) })),
  b.transport ?? o.transport, o.vat_rate,
).total
// { total, paid, due, state: 'PAID' | 'PARTIAL' | 'UNPAID' } for a PI; paid = sum of its payments.
export function payState(total, paid) {
  const p = round2(paid)
  const due = round2(Math.max(0, total - p))
  return { total, paid: p, due, state: due <= 0.01 && total > 0 ? 'PAID' : p > 0 ? 'PARTIAL' : 'UNPAID' }
}
export const PAY_BADGE = { PAID: ['Paid', 'b-ok'], PARTIAL: ['Partly paid', 'b-info'], UNPAID: ['Payment due', 'b-warn'] }

export const money = (n) =>
  (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const int = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-US'))

// 'YYYY-MM-DD' -> 'DD.MM.YYYY' (printed TAS documents and CSV exports)
export const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('.') : '')
// On-screen dates: '24 Oct 2026'. A timestamp is read in Riyadh time, a plain date as it is.
export const day = (d) => {
  if (!d) return ''
  const s = String(d)
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(s)
  return new Date(plain ? `${s}T00:00:00Z` : s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: plain ? 'UTC' : 'Asia/Riyadh' })
}
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' })

// Customer names are stored as "(English name) Arabic name". Split them so each script gets its own line
// and direction; anything else comes back as { en: name, ar: '' }.
const ARABIC = /[\u0600-\u06FF]/
export function splitName(name) {
  const s = String(name || '').trim()
  const m = s.match(/^\(([^)]*)\)\s*(.*)$/)
  if (m && ARABIC.test(m[2])) return { en: m[1].trim(), ar: m[2].trim() }
  return { en: s, ar: '' }
}

/** Return the next sequential code (e.g. CUS-119) after the highest matching prefix+digits entry. */
export function nextCode(codes, prefix = 'CUS-', digits = 3) {
  const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${esc}(\\d+)$`, 'i')
  let max = 0
  for (const c of codes || []) {
    const m = String(c || '').trim().match(re)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}${String(max + 1).padStart(digits, '0')}`
}

/** Parse and validate FG QC rows from FormData, optionally narrowed to a single `only_row` id. */
export function parseQcLines(fd) {
  const s = (k) => String(fd.get(k) || '').trim()
  const n = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v))
  const only = s('only_row')
  const rowIds = only ? fd.getAll('row').filter((id) => String(id) === only) : fd.getAll('row')
  const lines = rowIds.map((id) => ({
    id: Number(id), pass: n(fd.get(`pass_${id}`) || 0), b: n(fd.get(`b_${id}`) || 0), reject: n(fd.get(`reject_${id}`) || 0), reason: s(`reason_${id}`),
  })).filter((l) => l.pass || l.b || l.reject)
  if (!lines.length) return { error: only ? 'Fill in Pass, B-grade or Reject for this row.' : 'Fill in at least one row (pass, B-grade or reject).' }
  if (lines.some((l) => [l.pass, l.b, l.reject].some((x) => !Number.isInteger(x) || x < 0))) return { error: 'Pieces must be whole numbers, 0 or more.' }
  if (lines.some((l) => l.reject > 0 && !l.reason)) return { error: 'Give the reason on every row with rejected pieces.' }
  return { lines }
}
