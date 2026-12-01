import { cache } from 'react'
import { db, fetchAll, rpcAll } from './server'
import { today } from './tas'

// fetchAll: 2,000+ materials, past Supabase's 1,000 rows per request. Same as before on errors: an empty list.
// ponytail: every material goes to every form; search on the server if the list grows much past this.
const all = (make) => fetchAll(make).then((data) => ({ data }), () => ({ data: [] }))

// Inventory masters for the forms and lists. cache(): once per request.
// missing = migrate-015 has not been run yet.
export const invMasters = cache(async () => {
  const [plants, stores, materials, vendors] = await Promise.all([
    db().from('plants').select('code, name').order('code'),
    db().from('stores').select('id, plant_code, code, name, type').order('plant_code').order('name'),
    all(() => db().from('materials').select('id, code, name, category, mat_type, uom, min_level, kind, color_code, thickness, width, cost_price').order('code').order('id')),
    all(() => db().from('vendors').select('id, code, name').order('name').order('id')),
  ])
  return {
    missing: !!plants.error,
    plants: plants.data || [], stores: stores.data || [], materials: materials.data || [], vendors: vendors.data || [],
  }
})

// Supabase error from an inventory call -> a sentence for the form.
export const invError = (e) => (/does not exist|Could not find the function/.test(e.message) ? 'Run migrate-015.sql in Supabase first.' : e.message)

export { storeLabel } from './tas'

// Stock report filters, shared by the page and its CSV: period (default this month), plant, store, text, below min.
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
export async function stockReport(sp) {
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`
  const p = { from, to, plant: sp.plant || '', store: /^\d+$/.test(sp.store || '') ? sp.store : '', q: String(sp.q || '').trim(), low: sp.low === '1' }
  const [{ data, error }, { stores }] = await Promise.all([
    rpcAll('stock_summary', { p_from: from, p_to: to, p_plant: p.plant || null, p_store: p.store ? Number(p.store) : null }),
    invMasters(),
  ])
  // Min level is a store rule: a production line (WIP) holding less than it is normal.
  const wip = new Set(stores.filter((s) => s.type === 'WIP').map((s) => s.id))
  const t = p.q.toLowerCase()
  const rows = (data || []).map((r) => ({ ...r, wip: wip.has(r.store_id) }))
    .filter((r) => (!t || `${r.code} ${r.name}`.toLowerCase().includes(t)) && (!p.low || isLow(r)))
  p.qs = new URLSearchParams(Object.entries({ ...p, low: p.low ? '1' : '' }).filter(([, v]) => v)).toString()
  return { rows, p, error }
}
export const isLow = (r) => !r.wip && r.min_level != null && Number(r.closing) < Number(r.min_level)

// Coil and core batches with something left on a line or in an RM store, for the DPR's "Batch on machine" box
// (migrate-034): [{ material_id, batch_no, qty, store_id, store, store_type }]; [] before migrate-032 runs.
export async function machineBatches() {
  const { stores, materials } = await invMasters()
  const kinds = new Set(['TOP_COIL', 'BOTTOM_COIL', 'CORE'])
  const mats = new Set(materials.filter((m) => kinds.has(m.kind)).map((m) => m.id))
  const where = Object.fromEntries(stores.filter((s) => s.type === 'RM' || s.type === 'WIP').map((s) => [s.id, s]))
  const rows = await fetchAll(() => db().from('batch_stock').select('store_id, material_id, batch_no, qty, first_id').gt('qty', 0).order('first_id').order('batch_no')).catch(() => [])
  return rows
    .filter((r) => mats.has(r.material_id) && where[r.store_id])
    .map((r) => ({ material_id: r.material_id, batch_no: r.batch_no, qty: r.qty, store_id: r.store_id, store: where[r.store_id].name, store_type: where[r.store_id].type }))
}
