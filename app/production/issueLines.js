import { calcDprBOM } from '@/lib/bom'

// Per-material stock context on the production order's line & plant RM store:
// own = issued to this order and not yet used; free = on line and held by no open order; rm = available in RM store.
export function rmStockMapFor(loaded) {
  const { position, rmStock } = loaded
  const ids = new Set([...Object.keys(position || {}), ...Object.keys(rmStock || {})])
  return Object.fromEntries([...ids].map((id) => {
    const pos = position[id] || {}
    const own = Math.max(0, (pos.issued || 0) - (pos.used || 0))
    const free = Math.max(0, (pos.line_stock || 0) - own - (pos.held_by_others || 0))
    return [String(id), { own, free, rm: rmStock[id] || 0 }]
  }))
}

export const issueMaterialsOf = (materials = []) =>
  materials.filter((m) => m.category !== 'SCRAP').map(({ id, code, name, uom }) => ({ id, code, name, uom }))

// Issue RM for one production order: the BOM for the pieces still to make, against this order's own material on the
// line, free line stock (held by no open order) and the RM store. Shared by the order page and the Issue RM pop-up.
// loaded = prodOrder(id); left = pieces still to make.
export function issueLinesFor(loaded, left, coreSettings, materials) {
  const { plan } = loaded
  if (!(left > 0)) return []
  const stockMap = rmStockMapFor(loaded)
  return calcDprBOM([{ fg_item: plan.f, good_qty: left }], coreSettings, materials).map((b) => {
    const st = stockMap[String(b.material_id)] || { own: 0, free: 0, rm: 0 }
    return {
      key: b.key, material_id: b.material_id, material_name: b.material_name, material_code: b.material_code, layer_name: b.layer_name,
      system_qty: b.system_qty, uom: b.uom, ...st,
    }
  })
}

export const leftOf = (plan) => Math.max(0, plan.items.reduce((n, i) => n + Number(i.qty), 0) - plan.items.reduce((n, i) => n + Number(i.produced_qty), 0))
