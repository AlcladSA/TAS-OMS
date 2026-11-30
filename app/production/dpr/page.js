import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { getSettings } from '@/lib/settings'
import { prodMissing, prodOrders, prodTabCounts } from '@/lib/production'
import { LinkBusy, RouteDialog } from '../../ui'
import ProdTabs from '../ProdTabs'
import OrdersTable from '../OrdersTable'
import DprDialog from './DprDialog'
import EntryForm from './EntryForm'

export async function generateMetadata({ searchParams }) {
  const sp = await searchParams
  if (/^\d+$/.test(sp.view || '')) {
    const { data } = await db().from('productions').select('dpr_no').eq('id', sp.view).maybeSingle()
    if (data?.dpr_no) return { title: { absolute: data.dpr_no } }
  }
  return { title: 'Production entries' }
}

// Production entries: only the production orders on the line (RM issued, pieces still to make), each with Enter
// output (a pop-up over the list, ?enter=<order>; saving comes back here). "Without an order" is the full page.
// ?view=<DPR id> opens a saved entry; finished orders and their entries are on History.
export default async function Dprs({ searchParams }) {
  const sp = await searchParams
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()
  const viewId = /^\d+$/.test(sp.view || '') ? sp.view : null
  const enterId = /^\d+$/.test(sp.enter || '') ? sp.enter : null

  const dprQuery = viewId
    ? db().from('productions')
        .select('*, line:stores(name, plant_code), plan:production_plans(id, plan_no), items:production_items(*, f:fg_items(id, code, color_name, m2_per_pc, thickness, width, length)), consumptions:production_consumptions(*, m:materials!material_id(code, name, uom), sm:materials!suggested_mat_id(code, name))')
        .eq('id', viewId).maybeSingle()
    : Promise.resolve({ data: null })
  const settingsQuery = viewId ? getSettings() : Promise.resolve(null)

  const [, missing, orders, counts, { data: viewDpr }, s] = await Promise.all([
    requireRole('plant'),
    prodMissing(),
    prodOrders({ open: true, term }),
    prodTabCounts(),
    dprQuery,
    settingsQuery,
  ])
  const list = orders.rows.filter((p) => p.step === 'LINE')
  const entering = enterId && list.find((p) => String(p.id) === enterId)

  let used = null
  let wastage = []
  let insp = null // FM/09 (migrate-035): { readings, checks, forms }; null before it runs
  if (viewDpr?.dpr_no) {
    // Scrap is read on its own: before migrate-022 the table doesn't exist and the DPR still opens.
    const [{ data }, { data: w }, r, c, f] = await Promise.all([
      db().from('stock_moves').select('qty, material_id, batch_no, m:materials(code, name, uom)').eq('ref_type', 'USE').eq('ref_no', viewDpr.dpr_no),
      db().from('production_wastage').select('*, m:materials(code, name)').eq('production_id', viewDpr.id).order('id'),
      db().from('dpr_inspections').select('*, f:fg_items(code)').eq('production_id', viewDpr.id).order('id'),
      db().from('qc_checks').select('*').in('form', ['FG_ONLINE', 'FG_FINAL']).order('code'),
      db().from('qc_forms').select('*').in('code', ['FG_ONLINE', 'FG_FINAL']),
    ])
    used = data
    wastage = w || []
    if (!r.error && c.data?.length) insp = { readings: r.data || [], checks: c.data, forms: Object.fromEntries((f.data || []).map((x) => [x.code, x])) }
  }
  const listHref = `/production/dpr${term ? `?${new URLSearchParams({ q: term })}` : ''}`

  return (
    <>
      <ProdTabs tab="dpr" missing={missing} counts={counts} />
      <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl"><i className="ph ph-factory" />On the line {list.length > 0 && <span className="badge b-info">{list.length}</span>}</h2>
          <div className="tbl-filters">
            <form className="sw"><i className="ph ph-magnifying-glass" /><input className="tsearch" name="q" defaultValue={term} placeholder="Production order no…" aria-label="Search production orders" /></form>
            <Link prefetch={false} href="/production/dpr/new" className="btn btn-ghost btn-sm" title="Output that has no production order"><LinkBusy /><i className="ph ph-plus" />Without an order</Link>
          </div>
        </div>
        <div className="tbl-wrap">
          <OrdersTable rows={list} act="output"
            empty={['No orders on the line', 'Orders appear here once their raw material is issued on Production orders.']} />
        </div>
      </div>

      {entering && (
        <RouteDialog icon="ph-factory" title={`Enter output · ${entering.plan_no}`} closeHref={listHref}>
          <EntryForm planId={entering.id} back={listHref} />
        </RouteDialog>
      )}

      {viewDpr && (
        <DprDialog
          dpr={viewDpr}
          used={used}
          wastage={wastage}
          s={s}
          closeHref={listHref}
          insp={insp}
        />
      )}
    </>
  )
}
