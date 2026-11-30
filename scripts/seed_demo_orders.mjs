// Demo data: opening stock of every RM material and (almost) every FG product, then 50 customer orders spread over
// every step: pending, rejected, cancelled, still to plan, waiting for RM, on the line, partly made, closed short,
// in QC, ready (from production and from FG stock), partly / fully dispatched, PI, part paid, paid, short closed.
// Uses the same database functions as the app. Run once on an empty database:
//   node --env-file=.env.local scripts/seed_demo_orders.mjs
import { createClient } from '@supabase/supabase-js'
import { calcDprBOM, DEFAULT_CORE_SETTINGS } from '../lib/bom.js'
import { calcM2, describe, lineTotal } from '../lib/tas.js'

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const BY = 'Hemant Gupta'
const TAG = 'Demo data'
const ok = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data }
const all = async (q) => {
  const out = []
  for (let f = 0; ; f += 1000) {
    const rows = ok(await q().range(f, f + 999), 'read')
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}
let s = 20261129
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1))
const pick = (a) => a[Math.floor(rnd() * a.length)]
const shuffle = (a) => a.map((x) => [rnd(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1])
const day = (n) => new Date(Date.UTC(2026, 10, 29) - n * 864e5).toISOString().slice(0, 10)
const log = (order_id, action, detail = null) => sb.from('order_events').insert({ order_id, by_name: BY, action, detail })

// ── Guard: run once ──
const { count: demo } = await sb.from('orders').select('*', { count: 'exact', head: true }).ilike('notes', `${TAG}%`)
if (demo) throw new Error('Demo orders are already in the database.')

const stores = ok(await sb.from('stores').select('id, code, type'), 'stores')
const RM = stores.find((x) => x.type === 'RM').id
const LINE = stores.find((x) => x.type === 'WIP').id
const FG = stores.find((x) => x.code === 'FG-01').id
const mats = await all(() => sb.from('materials').select('*').order('id'))
const fgs = await all(() => sb.from('fg_items').select('*').order('id'))
const custs = await all(() => sb.from('customers').select('*').order('id'))
const profiles = ok(await sb.from('profiles').select('id, full_name').eq('active', true), 'profiles')
const coreRows = ok(await sb.from('core_settings').select('*'), 'core settings')
const cores = coreRows.length ? coreRows : Object.values(DEFAULT_CORE_SETTINGS)
console.log(`${mats.length} materials, ${fgs.length} products, ${custs.length} customers, ${coreRows.length} core settings`)
if (process.env.DRY) {
  const b = calcDprBOM([{ fg_item: fgs.find((f) => f.id === 15), good_qty: 30 }], cores, mats)
  console.log(b.map((r) => `${r.layer_type} ${r.material_id} ${r.system_qty}`), b.missingCores)
  const t = Date.now()
  const good = fgs.filter((f) => { const x = calcDprBOM([{ fg_item: f, good_qty: 10 }], cores, mats); return !x.missingCores.length && x.every((r) => r.material_id || !(r.system_qty > 0)) })
  console.log(good.length, 'with full BOM', Date.now() - t, 'ms', Object.entries(good.reduce((a, f) => (a[`${f.brand}/${f.core}`] = (a[`${f.brand}/${f.core}`] || 0) + 1, a), {})))
  process.exit()
}

// ── 1. RM opening stock: every material in the RM store ──
const RM_QTY = { TOP_COIL: 8000, BOTTOM_COIL: 20000, CORE: 50000, ADHESIVE: 10000, MASKING: 60000 }
const { count: rmMoves } = await sb.from('stock_moves').select('*', { count: 'exact', head: true })
if (!rmMoves) {
  const lines = mats.map((m) => ({ store: RM, material: m.id, qty: m.kind === 'CORE' && m.uom === 'M2' ? 8000 : RM_QTY[m.kind] || 10000, note: TAG }))
  console.log('RM opening', ok(await sb.rpc('post_adjustment', { p_type: 'OPENING', p_date: day(60), p_lines: lines, p_by: BY }), 'RM opening'), `${lines.length} materials`)
}

// ── Products: whole spec, not B-grade, BOM fully matched (so the line can be issued) ──
const full = (f) => !f.b_grade && ['brand', 'grade', 'color_code', 'core', 'skin', 'width', 'length', 'thickness'].every((k) => f[k] != null && f[k] !== '')
const bomOf = (items) => calcDprBOM(items, cores, mats)
const usable = shuffle(fgs.filter(full).filter((f) => {
  const b = bomOf([{ fg_item: f, good_qty: 10 }])
  return !b.missingCores.length && b.every((r) => r.material_id || !(r.system_qty > 0))
}))
console.log(`${usable.length} products with a full BOM`)
const mto = usable.splice(0, 26) // made to order: no FG stock, so they go through production

// ── 2. FG opening stock: every other product ──
const stock = {}
const { count: fgMoves } = await sb.from('fg_moves').select('*', { count: 'exact', head: true })
if (!fgMoves) {
  const mtoIds = new Set(mto.map((f) => f.id))
  const lines = fgs.filter((f) => !f.b_grade && !mtoIds.has(f.id)).map((f) => ({ store: FG, item: f.id, qty: (stock[f.id] = int(20, 150)), note: TAG }))
  console.log('FG opening', ok(await sb.rpc('post_fg_adjustment', { p_type: 'OPENING', p_date: day(60), p_lines: lines, p_by: BY }), 'FG opening'), `${lines.length} products`)
}
else for (const m of await all(() => sb.from('fg_moves').select('fg_item_id, qty').eq('store_id', FG))) stock[m.fg_item_id] = (stock[m.fg_item_id] || 0) + Number(m.qty)
const fromStock = usable.filter((f) => stock[f.id] >= 60) // ready from FG stock, each product once

// ── Orders ──
const snapshot = (c) => ({
  customer_id: c.id, customer_code: c.code, customer_name: c.name,
  address: c.country && !(c.address || '').includes(c.country) ? [c.address, c.country].filter(Boolean).join(', ') : c.address,
  cr_no: c.cr_no, vat_no: c.vat_no, contact_no: c.mobile,
})
const custPool = shuffle(custs)
let n = 0
async function order(lines, daysAgo, note = '') {
  const c = custPool[n++ % custPool.length]
  const sp = profiles[n % profiles.length]
  const transport = rnd() < 0.5 ? 0 : int(3, 8) * 100
  const o = ok(await sb.from('orders').insert({
    quote_date: day(daysAgo), vat_rate: 0.15, ...snapshot(c), salesperson_id: sp.id, salesperson_name: sp.full_name,
    notes: `${TAG}${note ? ` · ${note}` : ''}`, transport, created_by: sp.id,
  }).select('id, quote_no, transport').single(), 'order')
  const rows = lines.map(({ f, qty }, i) => {
    const price = int(60, 140)
    const m2 = calcM2(Number(f.width), Number(f.length), qty)
    const l = { brand: f.brand, grade: f.grade, color_code: f.color_code, core: f.core, skin: f.skin, width: f.width, length: f.length, thickness: f.thickness }
    return { order_id: o.id, item_no: i + 1, ...l, color_name: f.color_name, uom: 'M2', description: describe({ ...l, color_name: f.color_name }), qty, m2, price, total: lineTotal(m2, qty, price) }
  })
  o.items = ok(await sb.from('order_items').insert(rows).select('id, item_no, fg_item_id, qty, price, width, length'), 'order lines')
  o.items.forEach((it, i) => { it.f = lines[i].f })
  await log(o.id, 'Quotation created', `${rows.length} line${rows.length > 1 ? 's' : ''}`)
  return o
}
const decide = async (o, status, reason) => {
  ok(await sb.from('orders').update({ status, action_by: BY, action_at: new Date().toISOString(), reject_reason: reason || null }).eq('id', o.id), status)
  await log(o.id, { APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled' }[status], reason || null)
}

// ── Production orders ──
const shift = () => (rnd() < 0.7 ? 'DAY' : 'NIGHT')
async function plan(f, parts, daysAgo, extraStock = 0) {
  const lines = parts.map(({ oi, qty }) => ({ item: f.id, qty, order_item: oi.id, remark: '' }))
  if (extraStock) lines.push({ item: f.id, qty: extraStock, order_item: null, remark: 'For stock' })
  const no = ok(await sb.rpc('create_plan', { p_head: { date: day(daysAgo), shift: shift(), line: LINE, notes: '', by: BY }, p_lines: lines }), 'create_plan')
  const p = ok(await sb.from('production_plans').select('id, plan_no, items:plan_items(id, qty, order_item_id)').eq('plan_no', no).single(), 'plan')
  p.f = f
  p.total = lines.reduce((t, l) => t + l.qty, 0)
  return p
}
async function issue(p) {
  const lines = bomOf([{ fg_item: p.f, good_qty: p.total }]).filter((r) => r.material_id && r.system_qty > 0).map((r) => ({ material: r.material_id, qty: r.system_qty }))
  ok(await sb.rpc('auto_issue_plan', { p_plan_id: p.id, p_lines: lines, p_by: BY }), 'auto_issue_plan')
  ok(await sb.from('production_plans').update({ released_at: new Date().toISOString() }).eq('id', p.id), 'release')
}
// made: { plan_item id: good pcs }; rejects go on the first row.
async function entry(p, made, daysAgo, rejected = 0) {
  const items = p.items.filter((pi) => made[pi.id] > 0).map((pi, i) => ({
    item: p.f.id, plan_item: String(pi.id), good: made[pi.id], rejected: i ? 0 : rejected, reason: i || !rejected ? '' : pick(['Scratch on top coil', 'Edge damage at cutting', 'Delamination at corner']),
  }))
  const sys = bomOf(items.map((r) => ({ fg_item: p.f, good_qty: r.good, rejected_qty: r.rejected })))
  const consumption = sys.filter((r) => r.material_id && r.system_qty > 0).map((r, i) => {
    const off = i === 0 && rnd() < 0.3 // now and then a top coil run a bit over, with its reason
    return {
      layer_type: r.layer_type, material_id: r.material_id, suggested_mat_id: r.material_id, system_qty: r.system_qty,
      actual_qty: off ? Math.round(r.system_qty * 1.07 * 10) / 10 : r.system_qty, uom: r.uom, reason: off ? 'Coil joint and trial run' : '', settings_snapshot: {},
    }
  })
  const no = ok(await sb.rpc('create_production', {
    p_head: { date: day(daysAgo), shift: shift(), line: String(LINE), plan: String(p.id), operator: pick(['Mahmoud', 'Imran', 'Rashid', 'Faisal']), notes: '', by: BY },
    p_items: items, p_usage: [], p_consumption: consumption,
  }), 'create_production')
  return ok(await sb.from('productions').select('id, dpr_no, items:production_items(id, good_qty)').eq('dpr_no', no).single(), 'entry')
}
async function qc(dpr, bGrade = 0) {
  const lines = dpr.items.map((x, i) => ({ id: x.id, pass: Number(x.good_qty) - (i ? 0 : bGrade), b: i ? 0 : bGrade, reject: 0, reason: i || !bGrade ? '' : 'Colour shade off' }))
  ok(await sb.rpc('qc_production', { p_lines: lines, p_by: BY }), 'qc_production')
}

// ── Ready from FG stock, DO, PI, payment ──
async function markReady(o) {
  for (const it of o.items) {
    ok(await sb.from('order_items').update({ ready_qty: it.qty, delivered_qty: it.qty, production_status: 'Ready for Dispatch', ready_at: new Date().toISOString() }).eq('id', it.id), 'ready')
  }
  await log(o.id, 'Marked ready for dispatch', o.items.map((it) => `Line ${it.item_no}: +${it.qty} PCS ready (${it.qty} total)`).join('; '))
}
async function ship(o, share, daysAgo) {
  const lines = o.items.map((it) => {
    const qty = share === 1 ? it.qty : Math.max(1, Math.floor(it.qty * share))
    return { id: it.id, qty, m2: calcM2(Number(it.width), Number(it.length), qty), it }
  })
  const info = { date: day(daysAgo), vehicle_no: `KSA ${int(1000, 9999)}`, transporter: pick(['Al Majdouie Logistics', 'Naqel', 'Own truck']), lr_no: `LR-${int(100, 999)}`, driver: pick(['Tariq', 'Sameer', 'Yousef']), transport: Number(o.transport) }
  const doNo = ok(await sb.rpc('generate_batch_do', { p_order: o.id, p_lines: lines.map(({ id, qty, m2 }) => ({ id, qty, m2 })), p_info: info, p_by: BY }), 'generate_batch_do')
  await log(o.id, 'DO generated & dispatched', `${doNo} · ${lines.length} line${lines.length > 1 ? 's' : ''} · Vehicle ${info.vehicle_no} · ${info.transporter}`)
  const batch = ok(await sb.from('order_batches').select('id').eq('do_no', doNo).single(), 'batch')
  return { ...batch, doNo, lines }
}
async function invoice(o, b) {
  const piNo = ok(await sb.rpc('generate_batch_pi', {
    p_batch: b.id, p_by: BY, p_note: null,
    p_lines: b.lines.map((l) => ({ order_item_id: l.id, qty: l.qty, m2: l.m2, price: l.it.price, total: lineTotal(l.m2, l.qty, Number(l.it.price)) })),
  }), 'generate_batch_pi')
  await log(o.id, 'PI generated', piNo)
  return piNo
}
async function pay(o, b, piNo, share, daysAgo) {
  const total = ok(await sb.rpc('batch_invoice_total', { p_batch: b.id }), 'invoice total')
  const amount = share === 1 ? Number(total) : Math.round(Number(total) * share * 100) / 100
  const method = pick(['Bank transfer', 'Bank transfer', 'Cheque', 'Cash'])
  const ref = `TRX-${int(10000, 99999)}`
  const st = ok(await sb.rpc('record_payment', { p_batch: b.id, p_amount: amount, p_date: day(daysAgo), p_method: method, p_ref: ref, p_note: '', p_by: BY }), 'record_payment')
  await log(o.id, 'Payment received', `${piNo}: SAR ${amount.toFixed(2)} · ${method} · ${ref} · ${st === 'PAID' ? 'paid in full' : 'part payment'}`)
}

// ── The 50 orders ──
const q = () => int(4, 16) * 10 // 40-160 pcs
const mt = () => mto.shift()
const st = () => fromStock.shift()
const stockQty = (f) => Math.min(stock[f.id], int(2, 6) * 10)
const count = {}
const did = (k) => { count[k] = (count[k] || 0) + 1 }

// A. Waiting for approval (5), B. rejected (2), C. cancelled (2): 1-3 lines from any product
for (let i = 0; i < 9; i++) {
  const lines = Array.from({ length: int(1, 3) }, () => ({ f: pick(usable), qty: q() }))
  const o = await order(lines, int(0, 6))
  if (i >= 7) { await decide(o, 'APPROVED'); await decide(o, 'CANCELLED', 'Customer postponed the project'); did('cancelled') }
  else if (i >= 5) { await decide(o, 'REJECTED', pick(['Price below the floor rate', 'Customer over credit limit'])); did('rejected') }
  else did('pending approval')
}
// D. Approved, not planned yet (5)
for (let i = 0; i < 5; i++) { const o = await order([{ f: mt(), qty: q() }], int(1, 4)); await decide(o, 'APPROVED'); did('to plan') }
// E. Waiting for RM (4 orders, 3 production orders: one makes the same product for 2 customer orders)
{
  const f = mt()
  const a = await order([{ f, qty: q() }], 5), b = await order([{ f, qty: q() }], 4)
  for (const o of [a, b]) await decide(o, 'APPROVED')
  await plan(f, [{ oi: a.items[0], qty: a.items[0].qty }, { oi: b.items[0], qty: b.items[0].qty }], 0)
  for (let i = 0; i < 2; i++) { const o = await order([{ f: mt(), qty: q() }], 3); await decide(o, 'APPROVED'); await plan(o.items[0].f, [{ oi: o.items[0], qty: o.items[0].qty }], 0) }
  for (let i = 0; i < 4; i++) did('waiting for RM')
}
// F. On the line: RM issued (4); one also makes 20 extra for stock
for (let i = 0; i < 4; i++) {
  const o = await order([{ f: mt(), qty: q() }], int(4, 7)); await decide(o, 'APPROVED')
  await issue(await plan(o.items[0].f, [{ oi: o.items[0], qty: o.items[0].qty }], 1, i === 0 ? 20 : 0)); did('on the line')
}
// G. Partly made: half made and checked, rest still on the line (1); closed short after half (1)
for (let i = 0; i < 2; i++) {
  const o = await order([{ f: mt(), qty: 120 }], 9); await decide(o, 'APPROVED')
  const p = await plan(o.items[0].f, [{ oi: o.items[0], qty: 120 }], 3); await issue(p)
  await qc(await entry(p, { [p.items[0].id]: 60 }, 2, 2))
  if (i) { ok(await sb.from('production_plans').update({ status: 'DONE', close_reason: 'Top coil finished: rest on a new order' }).eq('id', p.id), 'close short'); did('closed short') } else did('partly made')
}
// H. Made, in QC (4)
for (let i = 0; i < 4; i++) {
  const o = await order([{ f: mt(), qty: q() }], int(8, 11)); await decide(o, 'APPROVED')
  const p = await plan(o.items[0].f, [{ oi: o.items[0], qty: o.items[0].qty }], 2); await issue(p)
  await entry(p, { [p.items[0].id]: o.items[0].qty }, 1, i % 2 ? 2 : 0); did('in QC')
}
// I. Made and passed QC: ready to ship (4); one plan has a B-grade piece and one extra made
for (let i = 0; i < 4; i++) {
  const o = await order([{ f: mt(), qty: q() }], int(12, 16)); await decide(o, 'APPROVED')
  const p = await plan(o.items[0].f, [{ oi: o.items[0], qty: o.items[0].qty }], 4); await issue(p)
  await qc(await entry(p, { [p.items[0].id]: o.items[0].qty + (i ? 0 : 1) }, 3, i === 1 ? 3 : 0), i ? 0 : 1); did('ready (made)')
}
// J-P. From FG stock: ready, partly / fully dispatched, PI, part paid, paid, short closed
const stockOrder = async (daysAgo) => {
  const lines = Array.from({ length: int(1, 2) }, () => { const f = st(); return { f, qty: stockQty(f) } })
  const o = await order(lines, daysAgo); await decide(o, 'APPROVED'); await markReady(o); return o
}
for (let i = 0; i < 4; i++) { await stockOrder(int(2, 6)); did('ready (stock)') }
for (let i = 0; i < 3; i++) { const o = await stockOrder(int(8, 12)); await ship(o, 0.5, int(1, 4)); did('partly dispatched') }
for (let i = 0; i < 3; i++) { const o = await stockOrder(int(10, 15)); await ship(o, 1, int(2, 6)); did('dispatched, no PI') }
for (let i = 0; i < 3; i++) { const o = await stockOrder(int(14, 20)); const b = await ship(o, 1, int(6, 10)); await invoice(o, b); did('PI, unpaid') }
for (let i = 0; i < 2; i++) { const o = await stockOrder(int(20, 26)); const b = await ship(o, 1, int(10, 14)); await pay(o, b, await invoice(o, b), 0.3, int(3, 8)); did('PI, part paid') }
for (let i = 0; i < 2; i++) { const o = await stockOrder(int(28, 40)); const b = await ship(o, 1, int(15, 25)); await pay(o, b, await invoice(o, b), 1, int(5, 12)); did('paid in full') }
{
  const o = await stockOrder(30); const b = await ship(o, 0.5, 20); await invoice(o, b)
  ok(await sb.from('orders').update({ dispatch_status: 'SHORT_CLOSED', short_close_reason: 'Customer cancelled the balance' }).eq('id', o.id), 'short close')
  await log(o.id, 'Short closed', 'Customer cancelled the balance'); did('short closed')
}
console.log(n, 'orders:', count)
