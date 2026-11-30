import { db } from '@/lib/server'
import { invMasters, machineBatches, storeLabel } from '@/lib/inventory'
import { SHIFTS, fgItems, fgLabel } from '@/lib/production'
import { listCoreSettings } from '@/lib/bom-server'
import { qty, today } from '@/lib/tas'
import DprForm from './DprForm'

// A production entry (DPR) form: pieces, raw material used (with the coil / core batch) and scrap. Shared by the
// New entry page and the Enter output pop-up on Production entries. planId: an open production order (line, shift
// and its products filled in). back: where saving lands (the Production entries list from the pop-up).
export default async function EntryForm({ planId, back }) {
  const validPlanId = /^\d+$/.test(String(planId || '')) ? Number(planId) : null
  const [{ stores, materials }, fg, { data: options }, { settings: coreSettings }, plan, batchStock, posRows] = await Promise.all([
    invMasters(), fgItems(), db().rpc('item_options'), listCoreSettings(),
    validPlanId
      ? db().from('production_plans').select('id, plan_no, shift, line_store_id, status, items:plan_items(id, fg_item_id, qty, produced_qty, f:fg_items(code, color_name))').eq('id', validPlanId).maybeSingle().then((r) => r.data)
      : null,
    machineBatches(),
    validPlanId
      ? db().rpc('plan_rm_position', { p_plan: validPlanId }).then((r) => r.data || [], () => [])
      : [],
  ])
  const wip = stores.filter((s) => s.type === 'WIP')
  const planRows = plan?.status === 'OPEN' && plan.items.sort((a, b) => a.id - b.id).map((i) => ({
    item: String(i.fg_item_id), plan_item: String(i.id), planned: qty(Math.max(0, i.qty - i.produced_qty)),
    label: fgLabel(i.f),
  }))
  const planPosition = Object.fromEntries((posRows || []).map((r) => [
    String(r.material_id),
    { issued: Number(r.issued) || 0, used: Number(r.used) || 0, line_stock: Number(r.line_stock) || 0 },
  ]))
  const lineOptions = wip.map((s) => ({ value: String(s.id), label: storeLabel(s), badge: s.type }))
  const shiftOptions = Object.entries(SHIFTS).map(([k, l]) => ({ value: k, label: l }))
  const defaultLine = plan?.line_store_id ? String(plan.line_store_id) : (wip.length === 1 ? String(wip[0].id) : '')
  return (
    <DprForm
      fg={fg.filter((f) => !f.b_grade)}
      materials={materials}
      planRows={planRows || null}
      options={options || {}}
      coreSettings={coreSettings}
      batchStock={batchStock}
      plan={planRows ? { id: plan.id, plan_no: plan.plan_no } : null}
      back={back || ''}
      defaultDate={today()}
      defaultShift={plan?.shift || 'DAY'}
      defaultLine={defaultLine}
      shiftOptions={shiftOptions}
      lineOptions={lineOptions}
      planPosition={planPosition}
    />
  )
}
