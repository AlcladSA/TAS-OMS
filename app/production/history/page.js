import { requireRole } from '@/lib/server'
import { prodMissing, prodOrders, prodTabCounts } from '@/lib/production'
import ProdTabs from '../ProdTabs'
import OrdersTable from '../OrdersTable'

export const metadata = { title: 'Production history' }

// History: the production orders that are finished (done, closed short or cancelled), newest first. Open one to see
// its RM issues, production entries (DPRs) and QC.
export default async function ProductionHistory({ searchParams }) {
  const sp = await searchParams
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()
  const [, missing, orders, counts] = await Promise.all([
    requireRole('plant'), prodMissing(), prodOrders({ open: false, term }), prodTabCounts(),
  ])
  const list = orders.rows.filter((p) => ['DONE', 'CLOSED', 'CANCELLED'].includes(p.step))
  return (
    <>
      <ProdTabs tab="history" missing={missing} counts={counts} />
      <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl"><i className="ph ph-clock-counter-clockwise" />Completed production orders <span className="badge b-none">{list.length}</span></h2>
          <div className="tbl-filters">
            <form className="sw"><i className="ph ph-magnifying-glass" /><input className="tsearch" name="q" defaultValue={term} placeholder="Production order no…" aria-label="Search completed production orders" /></form>
          </div>
        </div>
        <div className="tbl-wrap">
          <OrdersTable rows={list} empty={[term ? 'No completed orders match' : 'No completed orders yet', 'Orders land here once all their pieces are made and checked, or they are closed.']} />
        </div>
      </div>
    </>
  )
}
