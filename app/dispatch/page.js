import { IntentLink, LinkBusy } from '../ui'
import { db, requireRole } from '@/lib/server'
import { fgPosition } from '@/lib/production'
import { getSettings } from '@/lib/settings'
import PlantClient from '../plant/PlantClient'

export const metadata = { title: 'Dispatch Items' }

// Dispatch Items (/dispatch; was /plant): every approved order line in 1 flat row.
// The plant marks items ready (partial/full), sets plant status, and generates Delivery Orders.
// Every open line is either still to make (nothing ready) or has pieces to ship, so three toggles cover it all.
// The old ?tab=open / pending / partial links still filter (SHOWS), they just have no toggle.
const TABS = {
  make: { label: 'To make', icon: 'ph-hourglass' },
  ready: { label: 'To ship', icon: 'ph-truck' },
  done: { label: 'Dispatched', icon: 'ph-check-circle' },
}
const ITEM = 'id, order_id, item_no, fg_item_id, brand, grade, color_code, color_name, core, width, length, thickness, description, qty, price, delivered_qty, ready_qty, dispatched_qty, balance_qty, production_status, coil_date'
const ORDER = 'orders!inner(id, quote_no, doc_no, do_date, customer_name, status, dispatch_status)'
const LIMIT = 300

// What each tab shows, as a filter on the line (balance_qty = qty - dispatched_qty, kept by the database).
const SHOWS = {
  make: (q) => q.gt('balance_qty', 0).lte('ready_qty', 0),
  open: (q) => q.gt('balance_qty', 0),
  ready: (q) => q.gt('balance_qty', 0).gt('ready_qty', 0),
  pending: (q) => q.gt('balance_qty', 0).eq('dispatched_qty', 0).lte('ready_qty', 0),
  partial: (q) => q.gt('balance_qty', 0).gt('dispatched_qty', 0),
  done: (q) => q.lte('balance_qty', 0),
}

export default async function Dispatch({ searchParams }) {
  const sp = await searchParams
  const tab = SHOWS[sp.tab] ? sp.tab : 'make'
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()

  // Lines of approved orders; a short-closed order's balance will never ship, so its lines leave the plant's lists.
  // A search matches the material, or the order's quote no, DO no or customer (ids: the matching orders).
  const lines = (cols, opts, ids) => {
    let q = db().from('order_items').select(cols, opts).eq('orders.status', 'APPROVED').filter('orders.dispatch_status', 'isdistinct', 'SHORT_CLOSED')
    if (term) q = q.or(`description.ilike.%${term}%,order_id.in.(${ids?.join(',') || -1})`)
    return q
  }
  const list = (ids) => SHOWS[tab](lines(`${ITEM}, ${ORDER}`, undefined, ids)).order('order_id', { ascending: false }).order('item_no').limit(LIMIT)
  // One round trip: role check, every tab's count (plant_counts, migrate-014) and, without a search, this tab's lines.
  // One filter can't mix line and order columns, so a search finds the matching orders first and reads the lines after.
  const [me, found, pc, first, fg] = await Promise.all([
    requireRole('plant'),
    term && db().from('orders').select('id').eq('status', 'APPROVED')
      .or(`doc_no.ilike.%${term}%,quote_no.ilike.%${term}%,customer_name.ilike.%${term}%`),
    db().rpc('plant_counts', { p_term: term || null }),
    !term && list(),
    // Free FG pieces per item, once an FG store for orders is set (Company Settings → Inventory).
    // fg_cap: with "Orders use FG stock" on, Mark ready offers no more than is free.
    getSettings().then(async (st) => ({ on: !!st.fg_store, link: !!st.fg_link, pos: st.fg_store ? await fgPosition() : {} })),
  ])
  const ids = found?.data?.map((o) => o.id)
  const tabs = Object.keys(TABS)
  const [{ data: rows, error: listError }, ...n] = await Promise.all([
    first || list(ids),
    // Until migrate-014 runs: one count query per tab.
    ...(pc.error ? tabs.map((k) => SHOWS[k](lines('id, orders!inner(id)', { count: 'exact', head: true }, ids))) : []),
  ])
  // plant_counts has open / ready / done (and older ones): To make = open lines with nothing ready.
  const counts = pc.error ? Object.fromEntries(tabs.map((k, i) => [k, n[i].count ?? 0]))
    : { make: (pc.data?.open ?? 0) - (pc.data?.ready ?? 0), ready: pc.data?.ready ?? 0, done: pc.data?.done ?? 0 }
  const error = found?.error || listError

  const href = (p) => `/dispatch${Object.keys(p).length ? `?${new URLSearchParams(p)}` : ''}`
  const tabHref = (t) => href({ ...(t !== 'make' && { tab: t }), ...(term && { q: term }) })
  const params = { ...(tab !== 'make' && { tab }), ...(term && { q: term }) }
  const here = href(params)
  const isOpen = tab !== 'done'
  const boss = ['admin', 'manager'].includes(me.role)
  const exportParams = new URLSearchParams({ ...(tab !== 'make' ? { tab } : {}), ...(term ? { q: term } : {}) })

  return (
    <div className="card">
      <div className="tbl-top">
        <nav className="tabs tabs-dynamic mb-0" aria-label="Which lines">
            {Object.entries(TABS).map(([k, t]) => {
              const isActive = tab === k
              const count = counts[k] ?? 0
              return (
                <IntentLink
                  key={k}
                  href={tabHref(k)}
                  className={`tab${isActive ? ' on' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  title={count > 0 ? `${t.label} (${count})` : t.label}
                  aria-label={count > 0 ? `${t.label} (${count})` : t.label}
                >
                  <LinkBusy />
                  <i className={`ph ${t.icon}`} />
                  <span className="tab-txt">{t.label}</span>
                  {count > 0 && <span className="badge b-none">{count}</span>}
                </IntentLink>
              )
            })}
        </nav>
        <div className="tbl-filters">
          <form className="sw">
            {tab !== 'make' && <input type="hidden" name="tab" value={tab} />}
            <i className="ph ph-magnifying-glass" />
            <input className="tsearch" name="q" defaultValue={term} placeholder="Quote no, customer, material…" aria-label="Search order lines" />
          </form>
          {boss && (
            <a className="btn btn-ghost btn-sm ic-only" title="Export CSV" aria-label="Export CSV" href={`/admin/export/lines?${exportParams}`}>
              <i className="ph ph-download-simple" /><span>Export</span>
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="banner error" style={{ margin: '0 20px 16px' }} title={error.message}>
          <i className="ph ph-warning-circle" />Couldn't load the order lines. Press Refresh to try again; if it keeps failing, tell the admin.
        </div>
      )}

      <PlantClient
        rows={rows?.map((r) => {
          const p = fg.on ? fg.pos[r.fg_item_id] : null
          return {
            ...r,
            fg_stock: fg.on ? (p?.stock ?? 0) : null,
            fg_reserved: fg.on ? (p?.reserved ?? 0) : null,
            fg_free: fg.on ? (p?.free ?? 0) : null,
            fg_in_qc: fg.on ? (p?.in_qc ?? 0) : null,
            fg_cap: fg.link,
          }
        })}
        isOpen={isOpen}
        here={here}
        tab={tab}
        counts={counts}
        tabHref={Object.fromEntries(Object.keys(TABS).map((k) => [k, tabHref(k)]))}
      />

      {rows?.length === LIMIT && (
        <div className="tbl-foot center">
          <span className="muted text-sm">Showing the first {LIMIT} lines — search to narrow it down.</span>
        </div>
      )}
    </div>
  )
}
