import Link from 'next/link'
import { db, requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { orderNeeds, prodMissing, prodOrder, prodOrders, prodTabCounts } from '@/lib/production'
import { getSettings } from '@/lib/settings'
import { listCoreSettings } from '@/lib/bom-server'
import { can, money, qty, today } from '@/lib/tas'
import { LinkBusy } from '../ui'
import ProdTabs from './ProdTabs'
import OrdersTable from './OrdersTable'
import CreateOrderDialog from './CreateOrderDialog'
import IssueRmDialog from './IssueRmDialog'
import { issueLinesFor, issueMaterialsOf, leftOf, rmStockMapFor } from './issueLines'

export const metadata = { title: 'Production' }

// Production: To make (?view=need: what approved orders still need, Create production order per product) and
// Production orders: only the orders waiting for RM, each with Issue RM. Orders on the line are on Production entries,
// pieces waiting for QC on FG QC, finished orders on History. ?new=<fg item id> opens Create production order.
export default async function Production({ searchParams }) {
  const sp = await searchParams
  const view = sp.view === 'need' ? 'need' : '' // the To make tab, or the production orders
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()
  const newItem = /^\d+$/.test(sp.new || '') ? Number(sp.new) : null
  const issueId = /^\d+$/.test(sp.issue || '') ? sp.issue : null // ?issue=<order>: the Issue RM pop-up

  const [me, missing, s, needs, orders, counts] = await Promise.all([
    requireRole('plant'), prodMissing(), getSettings(), orderNeeds(), prodOrders({ open: true, term }), prodTabCounts(),
  ])
  const canPlan = can(me, 'manager')
  const rows = sp.need === 'all' ? needs.rows : needs.rows.filter((r) => r.short > 0)
  const list = orders.rows.filter((p) => p.step === 'RM')

  // Create production order: the product, its open customer order lines, lines to make on, and the material figures.
  let create = null
  if (newItem && canPlan) {
    const [{ stores, materials }, { settings: coreSettings }, { data: rm }] = await Promise.all([
      invMasters(), listCoreSettings(), rpcAll('stock_summary', { p_from: today(), p_to: today(), p_plant: null, p_store: null }),
    ])
    const row = needs.rows.find((r) => r.fg_item_id === newItem)
    const f = row?.f || needs.items.find((x) => x.id === newItem)
    const keep = new Set(stores.filter((x) => ['RM', 'WIP'].includes(x.type)).map((x) => x.id))
    const stock = {}
    for (const r of rm || []) if (keep.has(r.store_id) && Number(r.closing)) (stock[r.store_id] ??= {})[r.material_id] = Number(r.closing)
    if (f) create = { f, short: row?.short || 0, lines: row?.lines || [], wip: stores.filter((x) => x.type === 'WIP'), stores: stores.filter((x) => keep.has(x.id)), stock, materials, coreSettings }
  }
  // Issue RM pop-up: the order still waiting for RM, and what it is short of.
  let issue = null
  if (issueId && !view && canPlan) {
    const [loaded, { materials }, { settings: coreSettings }] = await Promise.all([prodOrder(issueId), invMasters(), listCoreSettings()])
    if (loaded && loaded.plan.status === 'OPEN') {
      const left = leftOf(loaded.plan)
      issue = {
        plan: loaded.plan,
        left,
        lines: issueLinesFor(loaded, left, coreSettings, materials),
        materials: issueMaterialsOf(materials),
        stockMap: rmStockMapFor(loaded),
        rmBatches: loaded.rmBatches || [],
      }
    }
  }
  const hrefOf = (p) => `/production?${new URLSearchParams({ ...(view && { view }), ...(term && { q: term }), ...(sp.need && { need: sp.need }), ...p })}`

  return (
    <>
      <ProdTabs tab="" missing={missing} on={view ? '/production?view=need' : '/production'} counts={{ ...counts, '/production?view=need': needs.rows.filter((r) => r.short > 0).length }} />
      {!s.fg_store && !missing && me.role === 'admin' && (
        <div className="banner warn mb-16"><i className="ph ph-warning" /><span>Pick the finished goods store orders ship from in Company Settings → Inventory, so its stock counts here.</span></div>
      )}
      {orders.error && <div className="banner warn mb-16"><i className="ph ph-warning" /><span>Run <b>migrate-024.sql</b> in Supabase: production orders need it.</span></div>}

      {/* To make tab: what orders still need, one production order per product */}
      {view && <div className="card">
        <div className="tbl-top">
          <div>
            <h2 className="tbl-ttl">
              <i className="ph ph-list-checks" />What orders still need
              {rows.length > 0 && <span className="badge b-none">{rows.length}</span>}
              {needs.toMake > 0 && <span className="badge b-bad">{qty(needs.toMake)} pcs still to make</span>}
            </h2>
            <span className="muted text-sm">Still to make = what approved orders need − in stock − in production − being checked. One production order per product.</span>
          </div>
          <nav className="tabs mb-0" aria-label="Needs filter">
            <Link prefetch={false} href={hrefOf({ need: '' })} scroll={false} className={`tab${sp.need !== 'all' ? ' on' : ''}`}><LinkBusy />Shortages</Link>
            <Link prefetch={false} href={hrefOf({ need: 'all' })} scroll={false} className={`tab${sp.need === 'all' ? ' on' : ''}`}><LinkBusy />All</Link>
          </nav>
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Product</th><th>Orders</th><th className="r">Orders need</th><th className="r">In stock</th><th className="r">In production</th><th className="r">Being checked</th><th className="r">Still to make</th><th className="r"><span className="sr-only">Plan</span></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.fg_item_id}>
                  <td data-label="Product">
                    <span className="mat-name">{r.f?.code}</span>
                    <span className="mat-sub">{[r.f?.color_name, `${money(r.f?.m2_per_pc)} M2 / pc`].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="text-sm" data-label="Orders">{[...new Set(r.lines.map((l) => l.quote_no))].join(', ') || <span className="muted">—</span>}</td>
                  <td className="num" data-label="Orders need">{qty(r.need)}</td>
                  <td className="num" data-label="In stock">{qty(Math.max(0, r.free))}</td>
                  <td className="num" data-label="In production">{r.planned ? qty(r.planned) : <span className="muted">0</span>}</td>
                  <td className="num" data-label="Being checked">{r.in_qc ? qty(r.in_qc) : <span className="muted">0</span>}</td>
                  <td className={`num fw6${r.short ? ' red' : ''}`} data-label="Still to make">{qty(r.short)}<span className="mat-sub">{money(r.short * (r.f?.m2_per_pc || 0))} M2</span></td>
                  <td className="r" data-label="">
                    {canPlan && (
                      <Link prefetch={false} href={hrefOf({ new: r.fg_item_id })} scroll={false} className={`btn btn-sm ${r.short > 0 ? 'btn-primary' : 'btn-ghost'}`} title="Create production order">
                        <LinkBusy /><i className="ph ph-calendar-plus" />Create order
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty"><i className="ph ph-check-circle" /><h3>Nothing to make</h3><p>Every approved order is covered by stock, a production order or pieces being checked. Use All to see every open order.</p></div>}
        </div>
      </div>}

      {/* Production orders tab */}
      {!view && <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl"><i className="ph ph-factory" />Waiting for RM {list.length > 0 && <span className="badge b-warn">{list.length}</span>}</h2>
          <div className="tbl-filters">
            <form className="sw" action="/production">
              <i className="ph ph-magnifying-glass" />
              <input className="tsearch" name="q" defaultValue={term} placeholder="Production order no…" aria-label="Search production orders" />
            </form>
            <form action="/production/print" target="_blank" className="d-flex ai-c gap-6" title="Every production order of one day on one ACP production plan sheet">
              <input type="date" name="date" defaultValue={today()} aria-label="Plan date to print" style={{ width: 150 }} />
              <button type="submit" className="btn btn-ghost btn-sm ic-only" title="Print day&apos;s plan" aria-label="Print day&apos;s plan"><i className="ph ph-printer" /><span>Print day&apos;s plan</span></button>
            </form>
          </div>
        </div>
        <div className="tbl-wrap">
          <OrdersTable rows={list} act="rm" canAct={canPlan}
            empty={['No orders waiting for RM', 'Create one from To make; orders already issued are on Production entries.']} />
        </div>
      </div>}

      {create && <CreateOrderDialog {...create} closeHref={hrefOf({ new: '' })} />}
      {issue && <IssueRmDialog {...issue} closeHref={term ? `/production?${new URLSearchParams({ q: term })}` : '/production'} />}
    </>
  )
}
