import Link from 'next/link'
import { db, orderCounts, requireRole } from '@/lib/server'
import { DISPATCH, STATUS, can, day, money, totals } from '@/lib/tas'
import { invTodo } from '@/lib/todo'
import { CustName, LinkBusy } from './ui'
import OrderActions from './orders/OrderActions'

export const metadata = { title: 'Dashboard' }

// One line of a count list in the side rail: name, a short note, the count on the right.
function Row({ href, n, label, sub }) {
  return (
    <Link prefetch={false} href={href} className={`dash-row${n > 0 ? ' has' : ''}`}>
      <span className="dash-row-lbl">{label}</span>
      {sub && <span className="dash-row-sub">{sub}</span>}
      <span className="dash-row-n">{n}</span>
    </Link>
  )
}

export default async function Dashboard() {
  const me = await requireRole()
  const boss = ['admin', 'manager'].includes(me.role)

  const [c, inv, { data: events }, { data: rawRecent }] = await Promise.all([
    orderCounts(me.role === 'sales' ? me.id : null),
    boss ? invTodo() : { po: 0, grn: 0, qc: 0, toPlan: 0, toPlanPcs: 0 },
    db().from('order_events')
      .select('id, at, by_name, action, detail, order_id, order:orders(quote_no, customer_name)')
      .order('id', { ascending: false }).limit(14),
    db().from('orders')
      .select('id, quote_no, quote_date, customer_name, status, dispatch_status, doc_no, transport, vat_rate, batches:order_batches(id, do_no, do_date, pi_no, pi_date, tax_invoice_path), items:order_items(qty, m2, price, total)')
      .not('status', 'in', '("REJECTED","CANCELLED")')
      .order('id', { ascending: false })
      .limit(30),
  ])

  const all = (rawRecent || []).map((o) => {
    const bs = o.batches || []
    return {
      ...o,
      total: totals(o.items || [], o.transport, o.vat_rate).total,
      needPi: o.status === 'APPROVED' && bs.some((b) => b.do_date && !b.pi_no),
      needTax: o.status === 'APPROVED' && bs.some((b) => b.pi_no && !b.tax_invoice_path),
    }
  })
  const recent = all.slice(0, 8)
  // shortcut: the to-do list looks at the latest 30 orders only, query the waiting orders directly if older ones get missed
  const todo = all.filter((o) => (o.status === 'PENDING' && can(me, 'approver')) || o.needPi || o.needTax).slice(0, 6)
  // The home page shows order and stock events; settings, user and list changes stay in the full log.
  const feed = (events || []).filter((ev) => !/^(Settings|User|Item list)/.test(ev.action)).slice(0, 6)
  const facClear = !(inv.po || inv.grn || inv.toPlan || inv.qc)
  const toApprove = c.PENDING || 0
  const inProduction = c.AWAIT_DISPATCH || 0
  const readyToShip = c.AWAIT_DO || 0
  const billing = (c.AWAIT_PI || 0) + (c.AWAIT_TAX || 0) + (c.AWAIT_PAYMENT || 0)
  const more = [
    can(me, 'plant') && ['/production/dpr/new', 'ph-gear-six', 'Enter shift output'],
    can(me, 'plant') && ['/inventory/issue/new', 'ph-arrows-left-right', 'Issue to line'],
    can(me, 'buying') && ['/inventory/po/new', 'ph-shopping-cart', 'New PO'],
  ].filter(Boolean)
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' })

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h2 className="dash-hi">{today}</h2>
          <div className="dash-role-row">
            <span className="dash-role">{me.full_name} · {me.role}</span>
          </div>
        </div>
        <div className="dash-acts">
          {can(me, 'sales') && (
            <Link prefetch={false} href="/orders/new" className="btn btn-primary btn-sm">
              <LinkBusy /><i className="ph ph-plus" />New quotation
            </Link>
          )}
          {/* With New quotation on show the factory actions fold into a menu; a plant or buying user sees them as buttons. */}
          {can(me, 'sales') && more.length > 0 ? (
            <details className="dl-menu q-menu">
              <summary className="btn btn-ghost btn-sm">
                <span className="q-label">More</span>
                <i className="ph ph-caret-down q-caret" />
              </summary>
              <div className="dl-list">
                {more.map(([href, icon, label]) => (
                  <Link key={href} prefetch={false} href={href} className="dl-item"><i className={`ph ${icon}`} />{label}</Link>
                ))}
              </div>
            </details>
          ) : more.map(([href, icon, label]) => (
            <Link key={href} prefetch={false} href={href} className="btn btn-ghost btn-sm">
              <LinkBusy /><i className={`ph ${icon}`} />{label}
            </Link>
          ))}
        </div>
      </div>

      <div className="dash-grid">
        <div className="dash-main">
          <section className="card dash-todo" aria-labelledby="h-todo">
            <div className="dash-card-head">
              <h2 id="h-todo">Waiting on you{todo.length ? <span className="dash-count">{todo.length}</span> : null}</h2>
              <Link prefetch={false} href="/orders">All active orders ({c.ACTIVE || 0}) →</Link>
            </div>
            {todo.map((o) => (
              <div key={o.id} className="dash-todo-row">
                <div className="dash-todo-main">
                  <div className="dash-todo-what">
                    {o.status === 'PENDING' ? 'Quote to approve' : o.needPi ? 'PI to make' : 'Tax invoice to upload'}
                    <Link prefetch={false} href={`/orders?view=${o.id}`} className="qno">{o.quote_no}</Link>
                  </div>
                  <div className="dash-todo-who"><CustName name={o.customer_name} /></div>
                </div>
                <div className="dash-todo-amt">
                  <span className="num fw7">SAR {money(o.total)}</span>
                  <span className="muted text-xs">{day(o.quote_date)}</span>
                </div>
                <div className="dash-todo-acts">
                  {o.status === 'PENDING' ? (
                    <OrderActions o={o} me={{ role: me.role }} back="/" />
                  ) : o.needPi ? (
                    <Link prefetch={false} href={`/orders?view=${o.id}&open_batch_pi=1`} className="btn btn-success"><i className="ph ph-receipt" />Make PI</Link>
                  ) : (
                    <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-warn"><i className="ph ph-upload-simple" />Upload invoice</Link>
                  )}
                </div>
              </div>
            ))}
            {!todo.length && <div className="dash-none">Nothing is waiting on you.</div>}
          </section>

          <section className="card dash-fill" aria-labelledby="h-recent">
            <div className="dash-card-head">
              <h2 id="h-recent">Recent orders</h2>
              <Link prefetch={false} href="/orders?show=all">All orders →</Link>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Quote no</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th>Date</th>
                    <th className="r">Total (SAR)</th>
                    <th className="r">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((o) => {
                    const { needPi, needTax } = o
                    return (
                      <tr key={o.id}>
                        <td className="nowrap">
                          <Link prefetch={false} href={`/orders?view=${o.id}`} className="qno">{o.quote_no}</Link>
                        </td>
                        <td className="fw6 c-cust">
                          <CustName name={o.customer_name} />
                        </td>
                        <td className="nowrap">
                          <span className={`badge b-${o.status}`}>{STATUS[o.status] || o.status}</span>{' '}
                          {o.status === 'APPROVED' && DISPATCH[o.dispatch_status] && (
                            <span className={`badge ${DISPATCH[o.dispatch_status][1]}`}>{DISPATCH[o.dispatch_status][0]}</span>
                          )}
                        </td>
                        <td className="nowrap muted text-xs">{day(o.quote_date)}</td>
                        <td className="num fw6 nowrap r">{money(o.total)}</td>
                        <td className="nowrap r">
                          {needPi ? (
                            <Link prefetch={false} href={`/orders?view=${o.id}&open_batch_pi=1`} className="btn btn-xs btn-success" title="Make PI">
                              <i className="ph ph-receipt" />PI
                            </Link>
                          ) : needTax ? (
                            <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-xs btn-warn" title="Upload invoice">
                              <i className="ph ph-upload-simple" />INV
                            </Link>
                          ) : (
                            <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-xs btn-ghost">
                              View
                            </Link>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {!recent.length && <tr><td colSpan={6} className="c muted">No orders yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="dash-side">
          <section className="card" aria-labelledby="h-pipe">
            <div className="dash-card-head">
              <h2 id="h-pipe">Orders by stage</h2>
              <Link prefetch={false} href="/orders">All active ({c.ACTIVE || 0}) →</Link>
            </div>
            <div className="dash-rows">
              <Row href="/orders?status=PENDING" n={toApprove} label="To approve" />
              <Row href="/orders?status=AWAIT_DISPATCH" n={inProduction} label="In production" />
              <Row href="/orders?status=AWAIT_DO" n={readyToShip} label="Ready to ship" />
              <Row
                href="/orders?status=AWAIT_PI"
                n={billing}
                label="Billing"
                sub={billing > 0 ? `${c.AWAIT_PI || 0} PI · ${c.AWAIT_TAX || 0} tax · ${c.AWAIT_PAYMENT || 0} payment` : ''}
              />
            </div>
          </section>

          {boss && (
            <section className="card" aria-labelledby="h-fac">
              <div className="dash-card-head">
                <h2 id="h-fac">Factory and stock</h2>
                <Link prefetch={false} href="/inventory">Inventory →</Link>
              </div>
              <div className="dash-rows">
                <Row href="/inventory/po" n={inv.po} label="POs to approve" />
                <Row href="/inventory/grn" n={inv.grn} label="Deliveries to receive" />
                <Row href="/production" n={inv.toPlan} label="Shortages" sub={inv.toPlanPcs > 0 ? `${inv.toPlanPcs} pcs needed` : ''} />
                <Row href="/production/qc" n={inv.qc} label="Pieces to check" />
              </div>
            </section>
          )}


          <section className="card dash-fill" aria-labelledby="h-act">
            <div className="dash-card-head">
              <h2 id="h-act">Latest activity</h2>
              {boss && <Link prefetch={false} href="/admin/activity">Full log →</Link>}
            </div>
            <div className="dash-activity-list">
              {feed.map((ev, i) => {
                // Consecutive events on the same order share one header.
                const same = i > 0 && feed[i - 1].order_id === ev.order_id
                return (
                  <div key={ev.id} className="dash-activity-item">
                    <div className="dash-act-acts">
                      <span className="fw6 text-sm">{ev.action}</span>
                      {!same && ev.order?.quote_no && <Link prefetch={false} href={`/orders?view=${ev.order_id}`} className="qno">{ev.order.quote_no}</Link>}
                      <span className="text-xs muted dash-act-by">{ev.by_name || 'System'} · {day(ev.at)}</span>
                    </div>
                    {ev.detail && <p className="dash-act-detail" title={ev.detail}>{ev.detail}</p>}
                  </div>
                )
              })}
              {!feed.length && <div className="c muted dash-activity-item">No activity yet.</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
