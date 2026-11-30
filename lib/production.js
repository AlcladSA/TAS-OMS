import { cache } from 'react'
import { db, fetchAll, rpcAll } from './server'
import { today } from './tas'

export const SHIFTS = { DAY: 'Day', NIGHT: 'Night' }

// migrate-017 not run yet.
export const prodMissing = cache(async () => !!(await db().from('fg_items').select('id', { count: 'exact', head: true })).error)

// FG items (product + size) for pickers and labels, and FG position per item (migrate-017). cache(): once per request.
export const fgItems = cache(async () => fetchAll(() => db().from('fg_items')
  .select('id, code, brand, grade, color_code, color_name, core, skin, width, length, thickness, b_grade, m2_per_pc').order('code')).catch(() => []))
export const fgLabel = (f) => (f ? (!f.code.includes(f.color_name) && f.color_name ? `${f.code} · ${f.color_name}` : f.code) : '')
// For LinesForm, which picks "materials": FG items counted in pieces.
export const fgAsMaterials = (list) => list.map((f) => ({ id: f.id, code: f.code, name: f.color_name || f.code, category: f.b_grade ? 'FG B-grade' : 'FG', uom: 'PCS' }))

// { [fg_item_id]: { stock, reserved, need, planned, in_qc, free, short } } — the orders' FG store (Company Settings).
// free = stock − reserved; short = what orders still need that no stock, plan or QC covers.
export const fgPosition = cache(async () => {
  const { data } = await rpcAll('fg_position', undefined, 'fg_item_id')
  return Object.fromEntries((data || []).map((r) => {
    const n = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v) || 0]))
    const free = n.stock - n.reserved
    return [r.fg_item_id, { ...n, free, short: Math.max(0, n.need - Math.max(0, free) - n.planned - n.in_qc) }]
  }))
})

// FG stock report filters (page + CSV): period (default this month) and store.
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
export async function fgReport(sp) {
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`
  const p = { from, to, store: /^\d+$/.test(sp.store || '') ? sp.store : '', q: String(sp.q || '').trim() }
  const { data, error } = await rpcAll('fg_stock_summary', { p_from: from, p_to: to, p_store: p.store ? Number(p.store) : null })
  const t = p.q.toLowerCase()
  const rows = (data || []).filter((r) => !t || `${r.code} ${r.color_name || ''}`.toLowerCase().includes(t))
  p.qs = new URLSearchParams(Object.entries(p).filter(([, v]) => v)).toString()
  return { rows, p, error }
}

// ── Production orders (migrate-024): one product each, one line per customer order ──

// What open approved orders still need made, per product (fgPosition), with each product's open customer order lines
// oldest first and its shortage shared out over them (suggest). open = ordered − shipped − ready; planned = still to
// make on open production orders for that order line.
export const orderNeeds = cache(async () => {
  const [pos, items, lines, openPlanned] = await Promise.all([
    fgPosition(),
    fgItems(),
    fetchAll(() => db().from('order_items').select('id, order_id, fg_item_id, qty, dispatched_qty, ready_qty, orders!inner(quote_no, customer_name, status, dispatch_status)')
      .eq('orders.status', 'APPROVED').filter('orders.dispatch_status', 'isdistinct', 'SHORT_CLOSED')).catch(() => []),
    fetchAll(() => db().from('plan_items').select('order_item_id, qty, produced_qty, production_plans!inner(status)')
      .eq('production_plans.status', 'OPEN').not('order_item_id', 'is', null)).catch(() => []),
  ])
  const byId = Object.fromEntries(items.map((f) => [f.id, f]))
  const plannedOi = {}
  for (const x of openPlanned) plannedOi[x.order_item_id] = (plannedOi[x.order_item_id] || 0) + Math.max(0, x.qty - x.produced_qty)
  const orderLines = {}
  for (const l of [...lines].sort((a, b) => a.order_id - b.order_id || a.id - b.id)) {
    const open = l.qty - (l.dispatched_qty || 0) - (l.ready_qty || 0)
    if (open > 0) (orderLines[l.fg_item_id] ??= []).push({ id: l.id, order_id: l.order_id, quote_no: l.orders.quote_no, customer: l.orders.customer_name, open, planned: plannedOi[l.id] || 0 })
  }
  // B-grade lines (migrate-026) are filled from QC's B-grade stock only: never something to make.
  // Newest customer order first (lines are oldest first, so the last line's order is the newest).
  const latest = (r) => r.lines.at(-1)?.order_id || 0
  const rows = Object.values(pos).filter((p) => p.need > 0 && !byId[p.fg_item_id]?.b_grade).map((p) => ({ ...p, f: byId[p.fg_item_id], lines: orderLines[p.fg_item_id] || [] }))
    .sort((a, b) => latest(b) - latest(a) || (a.f?.code || '').localeCompare(b.f?.code || ''))
  for (const r of rows) {
    let left = Math.max(0, r.short)
    for (const ol of r.lines) {
      ol.suggest = Math.min(left, Math.max(0, ol.open - ol.planned))
      left -= ol.suggest
    }
  }
  return { rows, items, toMake: rows.reduce((n, r) => n + r.short, 0) }
})

// The step a production order is on: RM (waiting for raw material), LINE (on the line), QC (all made, pieces waiting
// for QC), DONE, CLOSED (closed short), CANCELLED.
export function planStep(p) {
  if (p.status === 'CANCELLED') return 'CANCELLED'
  const waitingQc = (p.dprs || []).some((d) => (d.items || []).some((x) => !x.qc_at && Number(x.good_qty) > 0))
  if (p.status === 'DONE') return waitingQc ? 'QC' : p.close_reason ? 'CLOSED' : 'DONE'
  if (!p.released_at) return 'RM'
  const planned = (p.items || []).reduce((n, i) => n + Number(i.qty), 0)
  const made = (p.items || []).reduce((n, i) => n + Number(i.produced_qty), 0)
  return made >= planned && waitingQc ? 'QC' : 'LINE'
}
export const STEPS = {
  RM: ['Waiting for RM', 'b-warn'], LINE: ['On the line', 'b-info'], QC: ['In QC', 'b-teal'],
  DONE: ['Done', 'b-ok'], CLOSED: ['Closed short', 'b-org'], CANCELLED: ['Cancelled', 'b-none'],
}

// Production orders for the list (newest first), each with its product, lines, entries and step.
export async function prodOrders({ open = true, term = '' } = {}) {
  let q = db().from('production_plans')
    .select('id, plan_no, plan_date, shift, status, released_at, release_note, close_reason, line:stores(id, name, plant_code), f:fg_items(code, color_name), items:plan_items(qty, produced_qty, o:orders(quote_no)), dprs:productions(id, items:production_items(good_qty, qc_at))')
    .order('plan_date', { ascending: false }).order('id', { ascending: false }).limit(200)
  // Open = still has work: on the floor, or all made (status DONE) with pieces waiting for QC.
  // ponytail: DONE orders come back too and are dropped here; the 200 newest are plenty while QC keeps up.
  if (open) q = q.in('status', ['OPEN', 'DONE'])
  if (term) q = q.ilike('plan_no', `%${term}%`)
  const { data, error } = await q
  const rows = (data || []).map((p) => ({ ...p, step: planStep(p) }))
  return { error, rows: open ? rows.filter((p) => ['RM', 'LINE', 'QC'].includes(p.step)) : rows }
}

// One production order with everything its page shows: lines (with their customer orders), issues, entries (with QC
// rows) and, per material, its position on the line (plan_rm_position).
export async function prodOrder(id) {
  if (!/^\d+$/.test(String(id || ''))) return null
  const { data: plan } = await db().from('production_plans')
    .select('*, line:stores(id, name, plant_code), f:fg_items(*), items:plan_items(*, oi:order_items(id, qty, dispatched_qty, ready_qty), o:orders(id, quote_no, customer_name)), issues:transfers(id, doc_no, doc_date, items:transfer_items(material_id, qty, m:materials(code, name, uom))), dprs:productions(id, dpr_no, prod_date, shift, by_name, items:production_items(*))')
    .eq('id', id).maybeSingle()
  if (!plan) return null
  plan.items?.sort((a, b) => a.id - b.id)
  plan.dprs?.sort((a, b) => a.id - b.id)
  plan.step = planStep(plan)
  const [{ data: position }, { data: rm }, { data: rmStores }] = await Promise.all([
    db().rpc('plan_rm_position', { p_plan: plan.id }),
    rpcAll('stock_summary', { p_from: today(), p_to: today(), p_plant: plan.line?.plant_code, p_store: null }),
    db().from('stores').select('id').eq('plant_code', plan.line?.plant_code).eq('type', 'RM').order('id'),
  ])
  const rmIds = new Set((rmStores || []).map((x) => x.id))
  const rmStoreId = rmStores?.[0]?.id
  const rmBatches = rmStoreId
    ? await fetchAll(() => db().from('batch_stock').select('material_id, batch_no, qty, first_id').eq('store_id', rmStoreId).gt('qty', 0).order('first_id').order('batch_no')).catch(() => [])
    : []
  const rmStock = {}
  for (const r of rm || []) if (rmIds.has(r.store_id)) rmStock[r.material_id] = (rmStock[r.material_id] || 0) + Number(r.closing)
  return {
    plan,
    position: Object.fromEntries((position || []).map((r) => [r.material_id, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]))])),
    rmStock,
    rmBatches: rmBatches.map(({ material_id, batch_no, qty: bq }) => ({ material_id, batch_no, qty: Number(bq) || 0 })),
  }
}

// The counts on the Production tabs: open orders per step (waiting for RM, on the line) and piece lines waiting for QC.
export const prodTabCounts = cache(async () => {
  const [{ rows }, { count: toCheck }] = await Promise.all([
    prodOrders({ open: true }),
    db().from('production_items').select('id', { count: 'exact', head: true }).is('qc_at', null).gt('good_qty', 0),
  ])
  return {
    '/production': rows.filter((p) => p.step === 'RM').length,
    '/production/dpr': rows.filter((p) => p.step === 'LINE').length,
    '/production/qc': toCheck || 0,
  }
})
