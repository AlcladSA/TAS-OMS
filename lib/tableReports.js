// Table reports: each one is a title, columns and a loader that returns rows. One page and one CSV route draw them all
// (app/admin/reports/[report]). Column types: text, date, int, qty, money, pct. sum: add the column up in the totals row.
import { db, fetchAll } from './server'
import { days } from './reports'
import { round2, today } from './tas'

const n = (v) => Number(v) || 0
const sum = (xs, f) => xs.reduce((t, x) => t + n(f(x)), 0)
const share = (a, b) => (b > 0 ? round2((a / b) * 100) : null)
// Group rows by a key; make() starts a group, add() folds one row into it.
function groupBy(rows, keyOf, make, add) {
  const m = new Map()
  for (const r of rows) {
    const k = keyOf(r)
    if (!m.has(k)) m.set(k, make(r))
    add(m.get(k), r)
  }
  return [...m.values()]
}
// What a PI is worth: its invoiced lines plus transport, plus VAT (the same sum as batch_invoice_total in migrate-023).
function piTotal(b) {
  const sub = round2(sum(b.items || [], (i) => i.invoiced_total ?? n(i.invoiced_m2 ?? i.do_m2) * n(i.invoiced_price ?? i.order_item?.price)))
  const tr = round2(b.transport ?? b.order?.transport ?? 0)
  return round2(sub + tr + round2((sub + tr) * n(b.order?.vat_rate ?? 0.15)))
}
const itemName = (i) => [i.brand, i.grade, i.color_code, i.color_name, i.thickness ? `${n(i.thickness)} mm` : ''].filter(Boolean).join(' ')

export const TABLE_REPORTS = {
  receivables: {
    title: 'Receivables ageing', periodless: 'Unpaid PIs as of today, oldest first',
    cols: [
      ['pi_no', 'PI no', 'text'], ['pi_date', 'PI date', 'date'], ['customer', 'Customer', 'text'], ['quote_no', 'Quote no', 'text'],
      ['total', 'PI total (SAR)', 'money', 'sum'], ['paid', 'Paid', 'money', 'sum'], ['due', 'Still due', 'money', 'sum'], ['age', 'Days since PI', 'int'], ['bucket', 'Age band', 'text'],
    ],
    empty: 'Nothing is owed: every PI is paid.',
    async load() {
      const now = today()
      const [batches, pays] = await Promise.all([
        fetchAll(() => db().from('order_batches')
          .select('id, pi_no, pi_date, transport, items:batch_items(invoiced_total, invoiced_m2, invoiced_price, do_m2, order_item:order_items(price)), order:orders!inner(quote_no, customer_name, transport, vat_rate, status)')
          .not('pi_no', 'is', null).eq('paid_full', false).eq('order.status', 'APPROVED')),
        fetchAll(() => db().from('payments').select('batch_id, amount')),
      ])
      const paidOf = (id) => round2(sum(pays.filter((p) => p.batch_id === id), (p) => p.amount))
      const band = (a) => (a <= 30 ? '0–30 days' : a <= 60 ? '31–60 days' : a <= 90 ? '61–90 days' : 'Over 90 days')
      const rows = batches.map((b) => {
        const total = piTotal(b)
        const paid = paidOf(b.id)
        const age = b.pi_date ? Math.max(0, Math.floor(days(b.pi_date, now))) : 0
        return { pi_no: b.pi_no, pi_date: b.pi_date, customer: b.order.customer_name, quote_no: b.order.quote_no, total, paid, due: round2(total - paid), age, bucket: band(age), bad: age > 60 }
      }).filter((r) => r.due > 0.01).sort((a, b) => b.age - a.age)
      const inBand = (l) => round2(sum(rows.filter((r) => r.bucket === l), (r) => r.due))
      return { rows, facts: [['Total still due (SAR)', round2(sum(rows, (r) => r.due)), 'money'], ['0–30 days', inBand('0–30 days'), 'money'], ['31–60 days', inBand('31–60 days'), 'money'], ['61–90 days', inBand('61–90 days'), 'money'], ['Over 90 days', inBand('Over 90 days'), 'money', 'bad']] }
    },
  },

  payments: {
    title: 'Payments received',
    cols: [['paid_on', 'Received on', 'date'], ['customer', 'Customer', 'text'], ['quote_no', 'Quote no', 'text'], ['pi_no', 'PI no', 'text'], ['method', 'Method', 'text'], ['reference', 'Reference', 'text'], ['by_name', 'Entered by', 'text'], ['amount', 'Amount (SAR)', 'money', 'sum']],
    empty: 'No payments were received in this period.',
    async load({ from, to }) {
      const pays = await fetchAll(() => db().from('payments')
        .select('id, amount, paid_on, method, reference, by_name, order:orders(quote_no, customer_name), batch:order_batches(pi_no)')
        .gte('paid_on', from).lte('paid_on', to).order('paid_on', { ascending: false }).order('id', { ascending: false }))
      const rows = pays.map((p) => ({ ...p, customer: p.order?.customer_name, quote_no: p.order?.quote_no, pi_no: p.batch?.pi_no }))
      const byMethod = groupBy(rows, (r) => r.method || 'Not given', (r) => ({ m: r.method || 'Not given', v: 0 }), (g, r) => { g.v += n(r.amount) })
      return { rows, facts: [['Received (SAR)', round2(sum(rows, (r) => r.amount)), 'money'], ['Payments', rows.length, 'int'], ...byMethod.map((g) => [g.m, round2(g.v), 'money'])] }
    },
  },

  'sales-items': {
    title: 'Sales by item', note: 'Approved orders by quote date',
    cols: [['item', 'Item', 'text'], ['orders', 'Orders', 'int'], ['pcs', 'Pieces', 'int', 'sum'], ['m2', 'M²', 'money', 'sum'], ['value', 'Value before VAT (SAR)', 'money', 'sum'], ['share', 'Share of value', 'pct']],
    empty: 'No approved orders in this period.',
    async load({ from, to }) {
      const lines = await fetchAll(() => db().from('order_items')
        .select('order_id, brand, grade, color_code, color_name, thickness, qty, m2, total, order:orders!inner(status, quote_date)')
        .eq('order.status', 'APPROVED').gte('order.quote_date', from).lte('order.quote_date', to))
      const rows = groupBy(lines, itemName, (l) => ({ item: itemName(l) || '—', ids: new Set(), pcs: 0, m2: 0, value: 0 }), (g, l) => { g.ids.add(l.order_id); g.pcs += n(l.qty); g.m2 += n(l.m2); g.value += n(l.total) })
      const all = sum(rows, (r) => r.value)
      return { rows: rows.map((r) => ({ ...r, orders: r.ids.size, m2: round2(r.m2), value: round2(r.value), share: share(r.value, all) })).sort((a, b) => b.value - a.value) }
    },
  },

  backlog: {
    title: 'Order backlog', periodless: 'Approved orders with pieces still to ship, as of today',
    cols: [['quote_no', 'Quote no', 'text'], ['approved', 'Approved on', 'date'], ['customer', 'Customer', 'text'], ['ordered', 'Ordered pcs', 'int', 'sum'], ['shipped', 'Shipped pcs', 'int', 'sum'], ['left', 'Still to ship', 'int', 'sum'], ['value', 'Value still to ship, before VAT (SAR)', 'money', 'sum'], ['age', 'Days since approval', 'int']],
    empty: 'No backlog: every approved order is fully shipped.',
    async load() {
      const now = today()
      const orders = await fetchAll(() => db().from('orders')
        .select('id, quote_no, customer_name, action_at, items:order_items(qty, dispatched_qty, total)')
        .eq('status', 'APPROVED').not('dispatch_status', 'in', '("DISPATCHED","SHORT_CLOSED")'))
      const rows = orders.map((o) => {
        const ordered = sum(o.items, (i) => i.qty)
        const shipped = sum(o.items, (i) => i.dispatched_qty)
        const value = round2(sum(o.items, (i) => (n(i.qty) > 0 ? (Math.max(0, n(i.qty) - n(i.dispatched_qty)) / n(i.qty)) * n(i.total) : 0)))
        const age = o.action_at ? Math.max(0, Math.floor(days(o.action_at, now))) : 0
        return { quote_no: o.quote_no, approved: o.action_at, customer: o.customer_name, ordered, shipped, left: Math.max(0, ordered - shipped), value, age, bad: age > 30 }
      }).filter((r) => r.left > 0).sort((a, b) => b.age - a.age)
      return { rows, facts: [['Orders with a balance', rows.length, 'int'], ['Pieces still to ship', sum(rows, (r) => r.left), 'int'], ['Value still to ship (SAR)', round2(sum(rows, (r) => r.value)), 'money']] }
    },
  },

  lost: {
    title: 'Lost quotes', note: 'Rejected and cancelled quotes by quote date',
    cols: [['quote_no', 'Quote no', 'text'], ['quote_date', 'Date', 'date'], ['customer', 'Customer', 'text'], ['salesperson', 'Salesperson', 'text'], ['status', 'Outcome', 'text'], ['reason', 'Reason given', 'text'], ['value', 'Value incl. VAT (SAR)', 'money', 'sum']],
    empty: 'No quotes were rejected or cancelled in this period.',
    async load({ from, to }) {
      const orders = await fetchAll(() => db().from('orders')
        .select('id, quote_no, quote_date, customer_name, salesperson_name, status, reject_reason, transport, vat_rate, items:order_items(total)')
        .in('status', ['REJECTED', 'CANCELLED']).gte('quote_date', from).lte('quote_date', to).order('quote_date', { ascending: false }))
      const rows = orders.map((o) => {
        const sub = sum(o.items, (i) => i.total) + n(o.transport)
        return { quote_no: o.quote_no, quote_date: o.quote_date, customer: o.customer_name, salesperson: o.salesperson_name, status: o.status === 'REJECTED' ? 'Rejected' : 'Cancelled', reason: o.reject_reason || '—', value: round2(sub * (1 + n(o.vat_rate ?? 0.15))) }
      })
      return { rows, facts: [['Quotes lost', rows.length, 'int'], ['Rejected', rows.filter((r) => r.status === 'Rejected').length, 'int'], ['Cancelled', rows.filter((r) => r.status === 'Cancelled').length, 'int'], ['Value lost (SAR)', round2(sum(rows, (r) => r.value)), 'money']] }
    },
  },

  purchases: {
    title: 'Purchase register', note: 'Purchase orders by PO date; values before tax, in SAR',
    cols: [['po_no', 'PO no', 'text'], ['po_date', 'Date', 'date'], ['vendor', 'Vendor', 'text'], ['plant', 'Plant', 'text'], ['status', 'Status', 'text'], ['lines', 'Lines', 'int'], ['value', 'Ordered (SAR)', 'money', 'sum'], ['received', 'Received (SAR)', 'money', 'sum'], ['pending', 'Still to come (SAR)', 'money', 'sum'], ['pct', 'Received', 'pct']],
    empty: 'No purchase orders in this period.',
    async load({ from, to }) {
      const pos = await purchaseOrders(from, to)
      const rows = pos.map((p) => ({ po_no: p.po_no, po_date: p.po_date, vendor: p.vendor_name, plant: p.plant_code, status: p.status, lines: p.items.length, value: p.value, received: p.received, pending: round2(Math.max(0, p.value - p.received)), pct: share(p.received, p.value) }))
      return { rows, facts: [['Purchase orders', rows.length, 'int'], ['Ordered (SAR)', round2(sum(rows, (r) => r.value)), 'money'], ['Received (SAR)', round2(sum(rows, (r) => r.received)), 'money'], ['Still to come (SAR)', round2(sum(rows, (r) => r.pending)), 'money']] }
    },
  },

  vendors: {
    title: 'Purchases by vendor', note: 'Purchase orders by PO date and deliveries by GRN date',
    cols: [['vendor', 'Vendor', 'text'], ['pos', 'POs', 'int', 'sum'], ['value', 'Ordered (SAR)', 'money', 'sum'], ['received', 'Received (SAR)', 'money', 'sum'], ['share', 'Share of spend', 'pct'], ['delivered', 'Qty delivered', 'qty'], ['rejected', 'Qty rejected at QC', 'qty'], ['rejPct', 'Rejected', 'pct']],
    empty: 'No purchase orders or deliveries in this period.',
    async load({ from, to }) {
      const [pos, lines] = await Promise.all([purchaseOrders(from, to), grnLines(from, to)])
      const make = (name) => ({ vendor: name || '—', pos: 0, value: 0, received: 0, delivered: 0, rejected: 0 })
      const m = new Map()
      const of = (name) => m.get(name) || m.set(name, make(name)).get(name)
      pos.forEach((p) => { const g = of(p.vendor_name); g.pos++; g.value += p.value; g.received += p.received })
      lines.forEach((l) => { const g = of(l.g?.po?.vendor_name); g.delivered += n(l.qty); g.rejected += n(l.rejected_qty) })
      const all = sum([...m.values()], (g) => g.value)
      const rows = [...m.values()].map((g) => ({ ...g, value: round2(g.value), received: round2(g.received), share: share(g.value, all), rejPct: share(g.rejected, g.delivered), bad: g.delivered > 0 && g.rejected / g.delivered > 0.05 })).sort((a, b) => b.value - a.value)
      return { rows }
    },
  },

  'incoming-qc': {
    title: 'Incoming QC', note: 'Deliveries by GRN date',
    cols: [['grn_no', 'GRN no', 'text'], ['grn_date', 'Date', 'date'], ['vendor', 'Vendor', 'text'], ['material', 'Material', 'text'], ['qty', 'Received', 'qty'], ['accepted', 'Accepted', 'qty'], ['rejected', 'Rejected', 'qty'], ['rejPct', 'Rejected', 'pct'], ['remarks', 'QC remarks', 'text']],
    empty: 'No deliveries were received in this period.',
    async load({ from, to }) {
      const lines = await grnLines(from, to)
      const rows = lines.map((l) => ({ grn_no: l.g?.grn_no, grn_date: l.g?.grn_date, vendor: l.g?.po?.vendor_name, material: l.m ? `${l.m.name} (${l.m.uom})` : '—', qty: n(l.qty), accepted: n(l.accepted_qty), rejected: n(l.rejected_qty), rejPct: share(n(l.rejected_qty), n(l.qty)), remarks: l.qc_remarks || '', bad: n(l.rejected_qty) > 0 }))
        .sort((a, b) => (a.grn_date < b.grn_date ? 1 : -1))
      return { rows, facts: [['Delivery lines', rows.length, 'int'], ['Lines with a rejection', rows.filter((r) => r.rejected > 0).length, 'int', rows.some((r) => r.rejected > 0) ? 'bad' : ''], ['Quantity rejected', share(sum(rows, (r) => r.rejected), sum(rows, (r) => r.qty)), 'pct']] }
    },
  },

  stock: {
    title: 'Stock on hand', periodless: 'Raw material in every store as of today, valued at each material\'s cost price',
    cols: [['code', 'Code', 'text'], ['material', 'Material', 'text'], ['store', 'Store', 'text'], ['qty', 'On hand', 'qty'], ['uom', 'Unit', 'text'], ['min', 'Minimum level', 'qty'], ['value', 'Value (SAR)', 'money', 'sum']],
    empty: 'No stock is recorded yet.',
    async load() {
      // shortcut: adds up every stock move on each load; move to a database view if this report gets slow
      const moves = await fetchAll(() => db().from('stock_moves').select('qty, store_id, material_id, m:materials(code, name, uom, cost_price, min_level), s:stores(name, plant_code)').order('id'))
      const rows = groupBy(moves, (v) => `${v.material_id}|${v.store_id}`, (v) => ({ code: v.m?.code, material: v.m?.name, store: v.s ? `${v.s.name} (${v.s.plant_code})` : '—', uom: v.m?.uom, min: v.m?.min_level, cost: n(v.m?.cost_price), qty: 0 }), (g, v) => { g.qty += n(v.qty) })
        .map((g) => ({ ...g, qty: round2(g.qty), value: round2(g.qty * g.cost), bad: g.min != null && g.qty < n(g.min) }))
        .filter((g) => Math.abs(g.qty) > 0.0005).sort((a, b) => b.value - a.value)
      return { rows, facts: [['Materials in stock', new Set(rows.map((r) => r.code)).size, 'int'], ['Stock value (SAR)', round2(sum(rows, (r) => r.value)), 'money'], ['Below minimum level', rows.filter((r) => r.bad).length, 'int', rows.some((r) => r.bad) ? 'bad' : '']] }
    },
  },

  ledger: {
    title: 'Stock movements', note: 'Every raw-material movement by date',
    cols: [['move_date', 'Date', 'date'], ['code', 'Code', 'text'], ['material', 'Material', 'text'], ['store', 'Store', 'text'], ['type', 'Type', 'text'], ['ref_no', 'Document', 'text'], ['batch_no', 'Batch', 'text'], ['in', 'In', 'qty'], ['out', 'Out', 'qty'], ['by_name', 'By', 'text']],
    empty: 'No stock moved in this period.',
    async load({ from, to }) {
      const TYPE = { OPENING: 'Opening stock', ADJUST: 'Adjustment', GRN: 'Received (GRN)', ISSUE: 'Issued to line' }
      const moves = await fetchAll(() => db().from('stock_moves').select('id, move_date, qty, ref_type, ref_no, batch_no, by_name, m:materials(code, name, uom), s:stores(name)')
        .gte('move_date', from).lte('move_date', to).order('move_date', { ascending: false }).order('id', { ascending: false }))
      const rows = moves.map((v) => ({ move_date: v.move_date, code: v.m?.code, material: v.m ? `${v.m.name} (${v.m.uom})` : '—', store: v.s?.name, type: TYPE[v.ref_type] || v.ref_type, ref_no: v.ref_no, batch_no: v.batch_no || '', in: n(v.qty) > 0 ? n(v.qty) : null, out: n(v.qty) < 0 ? -n(v.qty) : null, by_name: v.by_name }))
      return { rows, facts: [['Movements', rows.length, 'int'], ['Receipts', rows.filter((r) => r.type === TYPE.GRN).length, 'int'], ['Issues to the line', rows.filter((r) => r.type === TYPE.ISSUE).length, 'int']] }
    },
  },

  'fg-quality': {
    title: 'Finished-goods quality', note: 'Pieces made by production date. First-pass yield = passed at QC ÷ pieces checked', roles: ['plant'],
    cols: [['item', 'Product', 'text'], ['made', 'Good pcs off the line', 'int', 'sum'], ['lineRej', 'Rejected on the line', 'int', 'sum'], ['pass', 'QC passed', 'int', 'sum'], ['b', 'QC B-grade', 'int', 'sum'], ['rej', 'QC rejected', 'int', 'sum'], ['waiting', 'Waiting for QC', 'int', 'sum'], ['fpy', 'First-pass yield', 'pct']],
    empty: 'No production in this period.',
    async load({ from, to }) {
      const lines = await fetchAll(() => db().from('production_items')
        .select('good_qty, rejected_qty, qc_pass, qc_b, qc_reject, fg:fg_items(code, brand, grade, color_name, thickness), production:productions!inner(prod_date)')
        .gte('production.prod_date', from).lte('production.prod_date', to))
      const rows = groupBy(lines, (l) => l.fg?.code || '—', (l) => ({ item: l.fg ? [l.fg.code, l.fg.color_name].filter(Boolean).join(' · ') : '—', made: 0, lineRej: 0, pass: 0, b: 0, rej: 0 }), (g, l) => { g.made += n(l.good_qty); g.lineRej += n(l.rejected_qty); g.pass += n(l.qc_pass); g.b += n(l.qc_b); g.rej += n(l.qc_reject) })
        .map((g) => { const checked = g.pass + g.b + g.rej; return { ...g, waiting: Math.max(0, g.made - checked), fpy: share(g.pass, checked), bad: checked > 0 && g.pass / checked < 0.95 } })
        .sort((a, b) => b.made - a.made)
      const t = (k) => sum(rows, (r) => r[k])
      return { rows, facts: [['Good pieces off the line', t('made'), 'int'], ['QC passed', t('pass'), 'int'], ['B-grade', t('b'), 'int'], ['QC rejected', t('rej'), 'int', t('rej') > 0 ? 'bad' : ''], ['First-pass yield', share(t('pass'), t('pass') + t('b') + t('rej')), 'pct']] }
    },
  },
}

// Purchase orders dated in the period with what was ordered and received, in SAR before tax.
async function purchaseOrders(from, to) {
  const pos = await fetchAll(() => db().from('purchase_orders')
    .select('id, po_no, po_date, plant_code, vendor_name, status, fx_rate, items:po_items(qty, rate, received_qty)')
    .gte('po_date', from).lte('po_date', to).order('po_date', { ascending: false }).order('id', { ascending: false }))
  return pos.map((p) => {
    const fx = n(p.fx_rate) || 1
    return { ...p, value: round2(sum(p.items, (i) => n(i.qty) * n(i.rate)) * fx), received: round2(sum(p.items, (i) => n(i.received_qty) * n(i.rate)) * fx) }
  })
}
// Delivery lines of GRNs dated in the period, with their vendor and material.
const grnLines = (from, to) => fetchAll(() => db().from('grn_items')
  .select('qty, accepted_qty, rejected_qty, qc_remarks, m:materials(name, uom), g:grns!inner(grn_no, grn_date, po:purchase_orders(vendor_name))')
  .gte('g.grn_date', from).lte('g.grn_date', to))
