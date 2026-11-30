import Link from 'next/link'
import { requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { SHIFTS, STEPS, orderNeeds, prodMissing, prodOrders } from '@/lib/production'
import { getSettings } from '@/lib/settings'
import { listCoreSettings } from '@/lib/bom-server'
import { can, day, money, qty, today } from '@/lib/tas'
import { ClickRow, LinkBusy } from '../ui'
import ProdTabs from './ProdTabs'
import CreateOrderDialog from './CreateOrderDialog'

export const metadata = { title: 'Production' }

const FILTERS = [['open', 'Open'], ['RM', 'Waiting for RM'], ['LINE', 'On the line'], ['QC', 'In QC'], ['all', 'All']]

// Production: what approved orders still need made (Create production order per product), and the production orders
// (one product each) with the step each is on. ?new=<fg item id> opens Create production order for that product.
export default async function Production({ searchParams }) {
  const sp = await searchParams
  const show = FILTERS.some(([k]) => k === sp.show) ? sp.show : 'open'
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()
  const newItem = /^\d+$/.test(sp.new || '') ? Number(sp.new) : null

  const [me, missing, s, needs, orders] = await Promise.all([
    requireRole('plant'), prodMissing(), getSettings(), orderNeeds(), prodOrders({ open: show !== 'all', term }),
  ])
  const canPlan = can(me, 'manager')
  const rows = sp.need === 'all' ? needs.rows : needs.rows.filter((r) => r.short > 0)
  const list = ['RM', 'LINE', 'QC'].includes(show) ? orders.rows.filter((p) => p.step === show) : orders.rows
  const count = (k) => orders.rows.filter((p) => p.step === k).length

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
  const hrefOf = (p) => `/production?${new URLSearchParams({ ...(show !== 'open' && { show }), ...(term && { q: term }), ...(sp.need && { need: sp.need }), ...p })}`

  return (
    <>
      <ProdTabs tab="" missing={missing} />
      {!s.fg_store && !missing && me.role === 'admin' && (
        <div className="banner warn mb-16"><i className="ph ph-warning" /><span>Pick the finished goods store orders ship from in Company Settings → Inventory, so its stock counts here.</span></div>
      )}
      {orders.error && <div className="banner warn mb-16"><i className="ph ph-warning" /><span>Run <b>migrate-024.sql</b> in Supabase: production orders need it.</span></div>}

      {/* What orders still need: one production order per product */}
      <div className="card mb-20">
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
                      <Link prefetch={false} href={hrefOf({ new: r.fg_item_id })} scroll={false} className={`btn btn-sm ${r.short > 0 ? 'btn-primary' : 'btn-ghost'}`}>
                        <LinkBusy /><i className="ph ph-calendar-plus" />Create production order
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty"><i className="ph ph-check-circle" /><h3>Nothing to make</h3><p>Every approved order is covered by stock, a production order or pieces being checked. Use All to see every open order.</p></div>}
        </div>
      </div>

      {/* Production orders */}
      <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl"><i className="ph ph-factory" />Production orders</h2>
          <div className="tbl-filters">
            <nav className="tabs mb-0" aria-label="Production order filter">
              {FILTERS.map(([k, label]) => (
                <Link key={k} prefetch={false} href={hrefOf({ show: k === 'open' ? '' : k })} scroll={false} className={`tab${show === k ? ' on' : ''}`}>
                  <LinkBusy />{label}{['RM', 'LINE', 'QC'].includes(k) && count(k) > 0 && <span className="badge b-none">{count(k)}</span>}
                </Link>
              ))}
            </nav>
            <form className="sw" action="/production">
              {show !== 'open' && <input type="hidden" name="show" value={show} />}
              <i className="ph ph-magnifying-glass" />
              <input className="tsearch" name="q" defaultValue={term} placeholder="Production order no…" aria-label="Search production orders" />
            </form>
            <form action="/production/print" target="_blank" className="d-flex ai-c gap-6" title="Every production order of one day on one ACP production plan sheet">
              <input type="date" name="date" defaultValue={today()} aria-label="Plan date to print" style={{ width: 150 }} />
              <button type="submit" className="btn btn-ghost btn-sm"><i className="ph ph-printer" />Print day&apos;s plan</button>
            </form>
          </div>
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Production order</th><th>Product</th><th>Customer orders</th><th>Date · shift · line</th><th className="r">Made / planned</th><th>Step</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const planned = p.items.reduce((n, i) => n + Number(i.qty), 0)
                const made = p.items.reduce((n, i) => n + Number(i.produced_qty), 0)
                return (
                  <ClickRow key={p.id} href={`/production/order/${p.id}`}>
                    <td className="nowrap"><Link prefetch={false} className="qno" href={`/production/order/${p.id}`}>{p.plan_no}</Link></td>
                    <td data-label="Product"><span className="mat-name">{p.f?.code || '—'}</span>{p.f?.color_name && <span className="mat-sub">{p.f.color_name}</span>}</td>
                    <td className="text-sm" data-label="Customer orders">{[...new Set(p.items.map((i) => i.o?.quote_no || 'Stock'))].join(', ')}</td>
                    <td data-label="Date · shift · line">{day(p.plan_date)} · {SHIFTS[p.shift]}<span className="mat-sub">{storeLabel(p.line)}</span></td>
                    <td className="num" data-label="Made / planned"><span className="fw6">{qty(made)}</span> / {qty(planned)}</td>
                    <td data-label="Step"><span className={`badge ${STEPS[p.step][1]}`}>{STEPS[p.step][0]}</span>{p.release_note && <span className="mat-sub" title={p.release_note}>{p.release_note.slice(0, 40)}</span>}</td>
                  </ClickRow>
                )
              })}
            </tbody>
          </table>
          {!list.length && <div className="empty"><i className="ph ph-factory" /><h3>No production orders here</h3><p>Create one from &ldquo;What orders still need&rdquo; above.</p></div>}
        </div>
      </div>

      {create && <CreateOrderDialog {...create} closeHref={hrefOf({ new: '' })} />}
    </>
  )
}
